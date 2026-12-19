import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import type { GitPlumbing } from '../projects/git.ts';
import {
  ancestorsOf,
  diskPath,
  type IgnoreRules,
  nulFields,
  PLUMBING_TIMEOUT_MS,
} from './tree-snapshot.ts';

/** Where git reads the repository's local exclude file, when that file is inside the project. */
export async function localExcludePath(git: GitPlumbing, root: string): Promise<string | null> {
  const path = (await git.run(root, ['rev-parse', '--git-path', 'info/exclude']))
    .toString('utf8')
    .trim();
  // A relative answer is inside the project's own `.git`; an absolute one is a shared git folder
  // (a linked worktree, a submodule) outside the project, which Frisket never writes.
  return isAbsolute(path) ? null : join(root, path);
}

/** The text of the repository's local exclude file, or empty when it has none. */
export async function readLocalExclude(git: GitPlumbing, root: string): Promise<string> {
  const path = await localExcludePath(git, root);
  if (path === null) return '';
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

/**
 * The ignore rules of the pre-turn tree, rebuilt in a scratch repository inside the proposal's
 * own folder: every `.gitignore` of the pre-turn tree at its path, the pre-turn local exclude
 * file, and the project's global excludes file. `check-ignore --no-index` then judges any path
 * against them, whatever the turn did to the rules on disk.
 */
export async function preTurnRules(
  git: GitPlumbing,
  root: string,
  rulesDir: string,
  baseTree: string,
  excludeText: string,
): Promise<IgnoreRules> {
  await rm(rulesDir, { recursive: true, force: true });
  await mkdir(rulesDir, { recursive: true });
  await git.run(rulesDir, ['init', '--quiet']);
  const lines = nulFields(
    await git.run(root, ['ls-tree', '-r', '-z', '--full-tree', baseTree], {
      timeoutMs: PLUMBING_TIMEOUT_MS,
    }),
  );
  for (const line of lines) {
    const tab = line.indexOf('\t');
    const path = line.slice(tab + 1);
    const [mode = '', , oid = ''] = line.slice(0, tab).split(' ');
    if (path.split('/').at(-1) !== '.gitignore' || !mode.startsWith('100')) continue;
    if (path.split('/').some((segment) => segment === '..' || segment === '.git')) continue;
    for (const folder of ancestorsOf(path)) {
      await mkdir(diskPath(rulesDir, folder), { recursive: true });
    }
    await writeFile(diskPath(rulesDir, path), await git.run(root, ['cat-file', 'blob', oid]));
  }
  await mkdir(join(rulesDir, '.git', 'info'), { recursive: true });
  await writeFile(join(rulesDir, '.git', 'info', 'exclude'), excludeText);
  const excludesFile = (
    await git.run(root, ['config', '--get', '--path', 'core.excludesFile'], {
      allowExitCodes: [1],
    })
  )
    .toString('utf8')
    .trim();
  const config = excludesFile === '' ? [] : ['-c', `core.excludesFile=${excludesFile}`];
  return {
    async ignored(paths) {
      if (paths.length === 0) return new Set();
      const output = await git.run(
        rulesDir,
        [...config, 'check-ignore', '--no-index', '-z', '--stdin'],
        { input: `${paths.join('\0')}\0`, allowExitCodes: [1], timeoutMs: PLUMBING_TIMEOUT_MS },
      );
      return new Set(nulFields(output));
    },
  };
}
