/**
 * Runs the projects host's location guards under Bun, the runtime the sidecar ships on (vitest
 * runs on Node, whose file system functions differ: Bun's callback `fs.realpath` is native, for
 * one). `bun-resolution.test.ts` runs this file with `bun` and checks the JSON it prints, so a
 * guard that only holds under Node shows up as a failing test.
 */
import { mkdir, mkdtemp, readdir, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ProjectOperationError } from './errors.ts';
import { pathRulesFor } from './path-safety.ts';
import { createProjectsHost } from './projects-host.ts';
import { createRecentsStore } from './recents.ts';

const linkDir = (target: string, path: string): Promise<void> =>
  symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');

/** The project error code a call fails with, or `accepted`. */
async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'accepted';
  } catch (error) {
    if (error instanceof ProjectOperationError) return error.code;
    throw error;
  }
}

const base = await realpath(await mkdtemp(join(tmpdir(), 'frisket-bun-probe-')));
try {
  const projectsFolder = join(base, 'Café projects');
  const home = join(base, 'Café home');
  await mkdir(projectsFolder);
  await mkdir(home);
  await linkDir(projectsFolder, join(base, 'projects-link'));
  await linkDir(home, join(base, 'home-link'));

  const projects = createProjectsHost({
    settings: () => ({ projectsFolder, defaultProviderId: 'claude' }),
    recents: createRecentsStore(join(base, 'config')),
    templates: {
      find: (id) => (id === 'landing' ? { id } : null),
      write: ({ projectRoot }) =>
        Promise.resolve({ ok: true, appRoot: join(projectRoot, 'app'), files: [] }),
    },
    git: { init: () => Promise.resolve() },
    rules: pathRulesFor(process.platform),
    home,
    now: () => new Date('2026-12-04T09:00:00.000Z'),
  });
  const picked = (path: string) => () =>
    projects.create({ name: 'Probe', templateId: 'landing', location: { kind: 'picked', path } });

  const results: Record<string, string> = {
    pickedProjectsFolderLink: await outcome(picked(join(base, 'projects-link'))),
    pickedNestedThroughLink: await outcome(picked(join(base, 'projects-link', 'a', 'b'))),
    projectsFolderHomeLink: await outcome(() =>
      projects.checkProjectsFolder(join(base, 'home-link')),
    ),
  };
  if (process.platform === 'darwin') {
    results.projectsFolderHomeNfd = await outcome(() =>
      projects.checkProjectsFolder(home.normalize('NFD')),
    );
    results.pickedProjectsFolderNfd = await outcome(picked(projectsFolder.normalize('NFD')));
  }
  process.stdout.write(
    `${JSON.stringify({
      bun: process.versions.bun ?? null,
      results,
      projectsFolderEntries: (await readdir(projectsFolder)).length,
    })}\n`,
  );
} finally {
  await rm(base, { recursive: true, force: true });
}
