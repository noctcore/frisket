import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createGitPlumbing } from '../projects/git.ts';
import { createProposalStore } from './proposal-store.ts';

// Windows without Developer Mode refuses to make links: every `symlink` here fails with EPERM.
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof fs>();
  return {
    ...real,
    symlink: () =>
      Promise.reject(Object.assign(new Error('operation not permitted'), { code: 'EPERM' })),
  };
});

// Each test runs dozens of real git processes, which are slow to start on Windows runners.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const gitIn = (dir: string, args: string[], input?: string): string =>
  execFileSync('git', args, {
    cwd: dir,
    input,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).toString('utf8');

describe.runIf(hasGit)('restoring a link without permission to make links (F14)', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'frisket links '));
    gitIn(root, ['init', '--quiet']);
    // A tracked link, checked out as a plain file holding its target (core.symlinks off).
    await fs.writeFile(join(root, 'link'), 'target.txt');
    const oid = gitIn(root, ['hash-object', '-w', '--stdin'], 'target.txt').trim();
    gitIn(root, ['update-index', '--add', '--cacheinfo', `120000,${oid},link`]);
    gitIn(root, ['commit', '--quiet', '-m', 'a link']);
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it('writes the link target as a plain file and finishes the discard', async () => {
    const proposals = createProposalStore({
      git: createGitPlumbing(),
      now: () => new Date('2026-12-19T10:00:00Z'),
      platform: 'win32',
    });
    const project = { id: 'project-1', root };
    const id = await proposals.beginTurn(project, 'Remove the link');
    await fs.rm(join(root, 'link'));
    const proposal = await proposals.finishTurn(project, id);
    expect(proposal?.files).toEqual([{ path: 'link', change: 'deleted' }]);
    await proposals.discard(project, id);
    expect(await fs.readFile(join(root, 'link'), 'utf8')).toBe('target.txt');
    expect(await proposals.list(project)).toEqual([]);
  });
});
