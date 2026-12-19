import {
  chmod,
  rmdir,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  stat,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { realpath as realpathCallback } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { promisify } from 'node:util';

import { ProjectEntrySchema, ProjectManifestSchema } from '@frisket/contracts';
import { findTemplate, templateSourceRoot, writeTemplate } from '@frisket/templates';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ProjectOperationError } from './errors.ts';
import { GitError, type GitRunner } from './git.ts';
import { readProjectManifest } from './manifest.ts';
import { pathRulesFor } from './path-safety.ts';
import {
  createProjectsHost,
  type ProjectsHost,
  type ProjectsHostDeps,
  type ProjectsSettings,
} from './projects-host.ts';
import { createRecentsStore, RECENTS_FILE } from './recents.ts';
import { createTemplateWriter } from './template-source.ts';
import type { TemplateWriter } from './templates.ts';

let base: string;
let projectsFolder: string;
let configDir: string;
let home: string;
let gitDirs: string[];
let gitFailure: GitError | null;
let templateFailure: Error | null;
let settings: ProjectsSettings;
let clock: number;

const fakeGit: GitRunner = {
  init: (dir) => {
    gitDirs.push(dir);
    return gitFailure === null ? Promise.resolve() : Promise.reject(gitFailure);
  },
};

let templateRequests: { projectRoot: string; projectName: string; projectId: string }[];

/** Behaves like `writeTemplate`: makes `app/`, writes a file, reports failure as a result. */
const fakeTemplates: TemplateWriter = {
  find: (id) => (id === 'landing' ? { id } : null),
  write: async ({ projectRoot, projectName, projectId }) => {
    templateRequests.push({ projectRoot, projectName, projectId });
    const appRoot = join(projectRoot, 'app');
    await mkdir(appRoot, { recursive: true });
    await writeFile(join(appRoot, 'index.html'), '<!doctype html>');
    if (templateFailure !== null) {
      return { ok: false, code: 'write-failed', message: templateFailure.message };
    }
    return { ok: true, appRoot, files: ['index.html'] };
  },
};

/** Directory links: junctions on Windows, where symlinks need admin rights. */
const linkDir = (target: string, path: string): Promise<void> =>
  symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');

function host(overrides: Partial<ProjectsHostDeps> = {}): ProjectsHost {
  return createProjectsHost({
    settings: () => settings,
    recents: createRecentsStore(configDir),
    templates: fakeTemplates,
    git: fakeGit,
    rules: pathRulesFor(process.platform),
    home: overrides.home ?? home,
    now: () => {
      clock += 1000;
      return new Date(clock);
    },
    newId: (() => {
      let next = 0;
      return () => `p${String((next += 1))}`;
    })(),
    ...overrides,
  });
}

/** The typed project error a call rejects with; fails the test if it resolves. */
async function failure(promise: Promise<unknown>): Promise<ProjectOperationError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ProjectOperationError);
  const typed = error as ProjectOperationError;
  // Wire messages never carry a path.
  expect(typed.message).not.toContain(base);
  return typed;
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'frisket-projects-')));
  projectsFolder = join(base, 'Projects');
  configDir = join(base, 'config');
  home = join(base, 'home');
  await mkdir(projectsFolder);
  await mkdir(home);
  gitDirs = [];
  gitFailure = null;
  templateFailure = null;
  templateRequests = [];
  settings = { projectsFolder, defaultProviderId: 'claude' };
  clock = Date.parse('2026-12-03T09:00:00.000Z');
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('projects.create in the projects folder', () => {
  it('writes the folder, the template, the data folders, git and the manifest', async () => {
    const projects = host();
    const { project, manifest } = await projects.create({
      name: 'Ledgerly',
      templateId: 'landing',
    });
    const root = join(projectsFolder, 'ledgerly');

    expect(project).toMatchObject({
      status: 'available',
      id: 'p1',
      name: 'Ledgerly',
      rootPath: root,
    });
    expect(ProjectManifestSchema.parse(manifest)).toMatchObject({
      id: 'p1',
      templateId: 'landing',
      providerId: 'claude',
      stage: 'references',
    });
    const onDisk: unknown = JSON.parse(await readFile(join(root, 'project.json'), 'utf8'));
    expect(onDisk).toEqual(manifest);
    expect(await readFile(join(root, 'app', 'index.html'), 'utf8')).toBe('<!doctype html>');
    expect((await readdir(join(root, '.frisket'))).sort()).toEqual([
      'proposals',
      'references',
      'tokens',
      'transcripts',
    ]);
    expect(gitDirs).toEqual([root]);
    expect(templateRequests).toEqual([
      { projectRoot: root, projectName: 'Ledgerly', projectId: 'p1' },
    ]);
    expect(await projects.list()).toEqual([project]);
  });

  it('picks the next free folder name for a second project with the same name', async () => {
    const projects = host();
    await projects.create({ name: 'Ledgerly', templateId: 'landing' });
    const second = await projects.create({ name: 'Ledgerly', templateId: 'landing' });
    expect(second.project.rootPath).toBe(join(projectsFolder, 'ledgerly-2'));
  });

  it('names the folder safely whatever the project name', async () => {
    const { project } = await host().create({ name: '  ../Café: Q1/Q2  ', templateId: 'landing' });
    expect(project.rootPath).toBe(join(projectsFolder, 'cafe-q1-q2'));
    expect(project.name).toBe('../Café: Q1/Q2');
  });

  it('refuses when no projects folder is set', async () => {
    settings = { ...settings, projectsFolder: null };
    const error = await failure(host().create({ name: 'A', templateId: 'landing' }));
    expect(error.code).toBe('projects-folder-unset');
  });

  it('refuses when the projects folder is gone', async () => {
    await rm(projectsFolder, { recursive: true });
    const error = await failure(host().create({ name: 'A', templateId: 'landing' }));
    expect(error.code).toBe('projects-folder-missing');
  });

  it.each([
    ['an unknown template', { name: 'A', templateId: 'nope' }],
    ['a blank name', { name: '   ', templateId: 'landing' }],
    ['a name with a control character', { name: 'A\u0007', templateId: 'landing' }],
  ])('refuses %s and writes nothing', async (_label, input) => {
    const error = await failure(host().create(input));
    expect(error.code).toBe('invalid-input');
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('removes the new folder when git is missing', async () => {
    gitFailure = new GitError('git-missing', 'git is not installed or not on PATH');
    const error = await failure(host().create({ name: 'A', templateId: 'landing' }));
    expect(error.code).toBe('git-missing');
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('removes the new folder when the template fails', async () => {
    templateFailure = new Error(`disk full at ${base}`);
    const error = await failure(host().create({ name: 'A', templateId: 'landing' }));
    expect(error.code).toBe('template-failed');
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('follows a projects folder that is itself a link', async () => {
    const linked = join(base, 'linked-projects');
    await linkDir(projectsFolder, linked);
    settings = { ...settings, projectsFolder: linked };
    const { project } = await host().create({ name: 'A', templateId: 'landing' });
    expect(project.rootPath).toBe(join(projectsFolder, 'a'));
  });
});

describe('projects.create in a picked folder', () => {
  it('creates a missing folder anywhere outside the protected ones', async () => {
    const picked = join(base, 'elsewhere', 'deep', 'brand');
    const { project } = await host().create({
      name: 'Brand',
      templateId: 'landing',
      location: { kind: 'picked', path: picked },
    });
    expect(project.rootPath).toBe(picked);
    expect(await readFile(join(picked, 'project.json'), 'utf8')).toContain('"Brand"');
  });

  it('uses an existing empty folder', async () => {
    const picked = join(base, 'empty');
    await mkdir(picked);
    const { project } = await host().create({
      name: 'Brand',
      templateId: 'landing',
      location: { kind: 'picked', path: picked },
    });
    expect(project.rootPath).toBe(picked);
  });

  it('removes every created parent when create fails', async () => {
    gitFailure = new GitError('git-failed', 'git init failed');
    const error = await failure(
      host().create({
        name: 'Brand',
        templateId: 'landing',
        location: { kind: 'picked', path: join(base, 'new-parent', 'brand') },
      }),
    );
    expect(error.code).toBe('git-failed');
    expect(await readdir(base)).not.toContain('new-parent');
  });

  it('leaves an existing picked folder empty again when create fails', async () => {
    const picked = join(base, 'empty');
    await mkdir(picked);
    templateFailure = new Error('boom');
    await failure(
      host().create({
        name: 'Brand',
        templateId: 'landing',
        location: { kind: 'picked', path: picked },
      }),
    );
    expect(await readdir(picked)).toEqual([]);
  });

  it('refuses a folder that is not empty, and a file', async () => {
    const full = join(base, 'full');
    await mkdir(full);
    await writeFile(join(full, 'notes.txt'), 'keep me');
    const file = join(base, 'file.txt');
    await writeFile(file, 'x');
    for (const path of [full, file]) {
      const error = await failure(
        host().create({ name: 'A', templateId: 'landing', location: { kind: 'picked', path } }),
      );
      expect(error.code).toBe('not-empty');
    }
    expect(await readFile(join(full, 'notes.txt'), 'utf8')).toBe('keep me');
  });

  it.each([
    ['the projects folder', () => projectsFolder],
    ['a parent of the projects folder', () => base],
    ['the home folder', () => home],
    ['a filesystem root', () => parse(base).root],
    ['the projects folder through ..', () => join(projectsFolder, 'sub', '..')],
    ['the home folder spelled with a trailing separator', () => `${home}/`],
  ])('refuses %s', async (_label, path) => {
    const error = await failure(
      host().create({
        name: 'A',
        templateId: 'landing',
        location: { kind: 'picked', path: path() },
      }),
    );
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses a link that points at a parent of the projects folder', async () => {
    const link = join(home, 'innocent');
    await linkDir(base, link);
    const error = await failure(
      host().create({ name: 'A', templateId: 'landing', location: { kind: 'picked', path: link } }),
    );
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses a missing folder under a link that resolves to the home folder', async () => {
    const link = join(base, 'to-home');
    await linkDir(home, link);
    const error = await failure(
      host().create({
        name: 'A',
        templateId: 'landing',
        location: { kind: 'picked', path: join(link, 'x', '..') },
      }),
    );
    expect(error.code).toBe('unsafe-location');
  });

  it('writes through a link into the real empty folder it points at', async () => {
    const real = join(base, 'real-empty');
    await mkdir(real);
    const link = join(base, 'link-to-empty');
    await linkDir(real, link);
    const { project } = await host().create({
      name: 'A',
      templateId: 'landing',
      location: { kind: 'picked', path: link },
    });
    expect(project.rootPath).toBe(real);
  });

  it('works with no projects folder set', async () => {
    settings = { ...settings, projectsFolder: null };
    const picked = join(base, 'brand');
    const { project } = await host().create({
      name: 'A',
      templateId: 'landing',
      location: { kind: 'picked', path: picked },
    });
    expect(project.rootPath).toBe(picked);
  });
});

describe('locations inside existing projects', () => {
  const picked = (path: string) =>
    host().create({ name: 'Evil', templateId: 'landing', location: { kind: 'picked', path } });

  it.each([
    ['the app folder', ['app', 'evil']],
    ['a data folder', ['.frisket', 'proposals']],
    ['the project root', []],
  ])('refuses a picked folder in %s of a project', async (_label, segments) => {
    const { project } = await host().create({ name: 'Alpha', templateId: 'landing' });
    const tree = async () => (await readdir(project.rootPath, { recursive: true })).sort();
    const before = await tree();
    expect((await failure(picked(join(project.rootPath, ...segments)))).code).toBe(
      'unsafe-location',
    );
    expect(gitDirs).toEqual([project.rootPath]);
    expect(await tree()).toEqual(before);
  });

  it('refuses a picked folder inside a project outside the projects folder', async () => {
    const { project } = await host().create({
      name: 'Beta',
      templateId: 'landing',
      location: { kind: 'picked', path: join(base, 'beta') },
    });
    expect((await failure(picked(join(project.rootPath, 'app', 'x')))).code).toBe(
      'unsafe-location',
    );
  });

  it('refuses a picked folder nested in the projects folder', async () => {
    expect((await failure(picked(join(projectsFolder, 'group', 'evil')))).code).toBe(
      'unsafe-location',
    );
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('allows a picked direct child of the projects folder', async () => {
    const { project } = await picked(join(projectsFolder, 'chosen'));
    expect(project.rootPath).toBe(join(projectsFolder, 'chosen'));
  });

  it('refuses a projects folder at or inside a project', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'Alpha', templateId: 'landing' });
    for (const folder of [project.rootPath, join(project.rootPath, 'app')]) {
      expect((await failure(projects.checkProjectsFolder(folder))).code).toBe('unsafe-location');
    }
    await mkdir(join(base, 'other'));
    await expect(projects.checkProjectsFolder(join(base, 'other'))).resolves.toBeUndefined();
  });

  it('refuses a projects folder that does not exist or is a file', async () => {
    const projects = host();
    const missing = await failure(projects.checkProjectsFolder(join(base, 'nowhere')));
    expect(missing.code).toBe('projects-folder-missing');
    await writeFile(join(base, 'plain.txt'), 'x');
    const file = await failure(projects.checkProjectsFolder(join(base, 'plain.txt')));
    expect(file.code).toBe('projects-folder-missing');
  });

  it.each(['EACCES', 'EPERM', 'EROFS', 'ENOSPC'])(
    'refuses a projects folder whose write probe fails with %s, on every system',
    async (code) => {
      const writeProbe = {
        make: () => Promise.reject(Object.assign(new Error(code), { code })),
        remove: () => Promise.resolve(),
      };
      const error = await failure(host({ writeProbe }).checkProjectsFolder(projectsFolder));
      expect(error.code).toBe('projects-folder-not-writable');
      const saved = await failure(host({ writeProbe }).checkSavedProjectsFolder());
      expect(saved.code).toBe('projects-folder-not-writable');
    },
  );

  it('probes with a unique folder inside the projects folder and removes it again', async () => {
    const made: string[] = [];
    const removed: string[] = [];
    const writeProbe = {
      make: async (prefix: string) => {
        const path = await mkdtemp(prefix);
        made.push(path);
        return path;
      },
      remove: async (path: string) => {
        removed.push(path);
        await rmdir(path);
      },
    };
    await host({ writeProbe }).checkProjectsFolder(projectsFolder);
    expect(made).toHaveLength(1);
    expect(made[0]?.startsWith(join(await realpath(projectsFolder), '.frisket-write-check-'))).toBe(
      true,
    );
    expect(removed).toEqual(made);
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('still passes when the probe folder cannot be removed, after one retry, logging only the errno', async () => {
    const logged: string[] = [];
    let removals = 0;
    const writeProbe = {
      make: (prefix: string) => mkdtemp(prefix),
      remove: (path: string) => {
        removals += 1;
        return Promise.reject(Object.assign(new Error(`busy ${path}`), { code: 'EBUSY' }));
      },
    };
    await expect(
      host({ writeProbe, log: (message) => void logged.push(message) }).checkProjectsFolder(
        projectsFolder,
      ),
    ).resolves.toBeUndefined();
    expect(removals).toBe(2);
    const probeLogs = logged.filter((line) => line.includes('write check'));
    expect(probeLogs).toHaveLength(1);
    expect(probeLogs[0]).toContain('EBUSY');
    expect(probeLogs[0]).not.toContain('frisket-write-check');
    expect(probeLogs[0]).not.toContain(projectsFolder);
  });

  it('removes the probe folder on the retry when the first removal fails', async () => {
    const logged: string[] = [];
    let removals = 0;
    const writeProbe = {
      make: (prefix: string) => mkdtemp(prefix),
      remove: async (path: string) => {
        removals += 1;
        if (removals === 1) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        await rmdir(path);
      },
    };
    await host({ writeProbe, log: (message) => void logged.push(message) }).checkProjectsFolder(
      projectsFolder,
    );
    expect(removals).toBe(2);
    expect(logged.filter((line) => line.includes('write check'))).toEqual([]);
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('checks the saved projects folder again, without a new pick', async () => {
    const projects = host();
    await expect(projects.checkSavedProjectsFolder()).resolves.toBeUndefined();
    await rm(projectsFolder, { recursive: true });
    expect((await failure(projects.checkSavedProjectsFolder())).code).toBe(
      'projects-folder-missing',
    );
    settings = { ...settings, projectsFolder: null };
    expect((await failure(projects.checkSavedProjectsFolder())).code).toBe('projects-folder-unset');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'refuses a saved projects folder that has become read only',
    async () => {
      await chmod(projectsFolder, 0o500);
      try {
        expect((await failure(host().checkSavedProjectsFolder())).code).toBe(
          'projects-folder-not-writable',
        );
      } finally {
        await chmod(projectsFolder, 0o700);
      }
    },
  );

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'refuses a projects folder it cannot write to',
    async () => {
      const locked = join(base, 'locked');
      await mkdir(locked);
      await chmod(locked, 0o500);
      try {
        const error = await failure(host().checkProjectsFolder(locked));
        expect(error.code).toBe('projects-folder-not-writable');
      } finally {
        await chmod(locked, 0o700);
      }
    },
  );

  it('refuses a default create when the projects folder was edited into a project', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'Alpha', templateId: 'landing' });
    settings = { ...settings, projectsFolder: join(project.rootPath, 'app') };
    expect((await failure(projects.create({ name: 'B', templateId: 'landing' }))).code).toBe(
      'unsafe-location',
    );
    expect(await readdir(join(project.rootPath, 'app'))).toEqual(['index.html']);
  });
});

describe('network and foreign paths', () => {
  // A UNC path on Windows (SMB would offer the user's credentials); a Windows path elsewhere.
  const foreign = process.platform === 'win32' ? '\\\\nas\\share\\brand' : 'C:\\Users\\me\\brand';

  it('refuses a picked location before touching the disk', async () => {
    const error = await failure(
      host().create({
        name: 'A',
        templateId: 'landing',
        location: { kind: 'picked', path: foreign },
      }),
    );
    expect(error.code).toBe('unsafe-location');
    expect(gitDirs).toEqual([]);
  });

  it('refuses it as the projects folder', async () => {
    expect((await failure(host().checkProjectsFolder(foreign))).code).toBe('unsafe-location');
    settings = { ...settings, projectsFolder: foreign };
    expect((await failure(host().create({ name: 'A', templateId: 'landing' }))).code).toBe(
      'unsafe-location',
    );
  });
});

describe('a picked folder that already exists', () => {
  it('is never removed when create fails after claiming it', async () => {
    const picked = join(base, 'pre-created');
    await mkdir(picked);
    gitFailure = new GitError('git-missing', 'git is not installed or not on PATH');
    const error = await failure(
      host().create({
        name: 'A',
        templateId: 'landing',
        location: { kind: 'picked', path: picked },
      }),
    );
    expect(error.code).toBe('git-missing');
    expect(await readdir(picked)).toEqual([]);
  });
});

describe('projects.list', () => {
  it('shows a project whose folder disappeared as unavailable instead of failing', async () => {
    const projects = host();
    const kept = await projects.create({ name: 'Kept', templateId: 'landing' });
    const gone = await projects.create({ name: 'Gone', templateId: 'landing' });
    await rm(gone.project.rootPath, { recursive: true });

    const list = await projects.list();
    expect(list.map((entry) => ProjectEntrySchema.parse(entry))).toEqual(list);
    // Newest first: Gone was created after Kept.
    expect(list).toEqual([
      expect.objectContaining({
        id: gone.project.id,
        status: 'unavailable',
        reason: 'folder-missing',
        name: 'Gone',
        rootPath: gone.project.rootPath,
      }),
      expect.objectContaining({ id: kept.project.id, status: 'available' }),
    ]);
  });

  it.each([
    ['manifest-missing', async (root: string) => rm(join(root, 'project.json'))],
    ['manifest-invalid', async (root: string) => writeFile(join(root, 'project.json'), '{ nope')],
    [
      'newer-version',
      async (root: string) => writeFile(join(root, 'project.json'), '{ "version": 99 }'),
    ],
    [
      'id-mismatch',
      async (root: string) => {
        const raw = JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as object;
        await writeFile(join(root, 'project.json'), JSON.stringify({ ...raw, id: 'other' }));
      },
    ],
  ])('marks a project as unavailable with %s', async (reason, damage) => {
    // A picked folder, so the scan of the projects folder does not see it again.
    const projects = host();
    const picked = join(base, 'picked');
    const { project } = await projects.create({
      name: 'A',
      templateId: 'landing',
      location: { kind: 'picked', path: picked },
    });
    await damage(project.rootPath);
    expect(await projects.list()).toEqual([
      expect.objectContaining({ id: project.id, status: 'unavailable', reason }),
    ]);
  });

  it('rebuilds a missing or corrupt index from the manifests in the projects folder', async () => {
    const { project } = await host().create({ name: 'A', templateId: 'landing' });
    for (const damage of [
      () => rm(join(configDir, RECENTS_FILE)),
      () => writeFile(join(configDir, RECENTS_FILE), '{ "version": 1, "projects": "x" }'),
      () => writeFile(join(configDir, RECENTS_FILE), 'garbage'),
    ]) {
      await damage();
      const list = await host().list();
      expect(list).toEqual([expect.objectContaining({ id: project.id, status: 'available' })]);
      const rebuilt: unknown = JSON.parse(await readFile(join(configDir, RECENTS_FILE), 'utf8'));
      expect(rebuilt).toMatchObject({ projects: [{ id: project.id, rootPath: project.rootPath }] });
    }
  });

  it('adds a project folder copied into the projects folder', async () => {
    const elsewhere = join(base, 'synced');
    const { project } = await host().create({
      name: 'Synced',
      templateId: 'landing',
      location: { kind: 'picked', path: elsewhere },
    });
    await rm(join(configDir, RECENTS_FILE));
    await rename(elsewhere, join(projectsFolder, 'synced'));
    expect(await host().list()).toEqual([
      expect.objectContaining({ id: project.id, rootPath: join(projectsFolder, 'synced') }),
    ]);
  });

  it('follows a project folder moved inside the projects folder', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'A', templateId: 'landing' });
    const moved = join(projectsFolder, 'renamed-folder');
    await rename(project.rootPath, moved);
    expect(await projects.list()).toEqual([
      expect.objectContaining({ id: project.id, status: 'available', rootPath: moved }),
    ]);
    expect((await projects.open(project.id)).project.rootPath).toBe(moved);
  });

  it('skips links and hidden folders in the projects folder', async () => {
    const outside = join(base, 'outside');
    await host().create({
      name: 'Outside',
      templateId: 'landing',
      location: { kind: 'picked', path: outside },
    });
    await rm(join(configDir, RECENTS_FILE));
    await linkDir(outside, join(projectsFolder, 'linked'));
    await mkdir(join(projectsFolder, '.hidden'));
    expect(await host().list()).toEqual([]);
  });

  it('is empty, not an error, with no projects folder and no index', async () => {
    settings = { ...settings, projectsFolder: null };
    expect(await host().list()).toEqual([]);
  });

  it('refreshes a name changed in project.json by hand', async () => {
    const projects = host();
    const { project, manifest } = await projects.create({ name: 'Old', templateId: 'landing' });
    await writeFile(
      join(project.rootPath, 'project.json'),
      JSON.stringify({ ...manifest, name: 'New' }),
    );
    expect(await projects.list()).toEqual([expect.objectContaining({ name: 'New' })]);
    const index: unknown = JSON.parse(await readFile(join(configDir, RECENTS_FILE), 'utf8'));
    expect(index).toMatchObject({ projects: [{ name: 'New' }] });
  });
});

describe('projects.open', () => {
  it('returns the manifest and moves the project to the top of the list', async () => {
    const projects = host();
    const first = await projects.create({ name: 'First', templateId: 'landing' });
    await projects.create({ name: 'Second', templateId: 'landing' });
    const opened = await projects.open(first.project.id);
    expect(opened.manifest).toEqual(first.manifest);
    expect(opened.project.lastOpenedAt > first.project.lastOpenedAt).toBe(true);
    expect((await projects.list()).map((entry) => entry.name)).toEqual(['First', 'Second']);
  });

  it('fails with unknown-project for an id it never saw', async () => {
    expect((await failure(host().open('nope'))).code).toBe('unknown-project');
  });

  it('fails with folder-missing when the folder is gone', async () => {
    const projects = host();
    const { project } = await projects.create({
      name: 'A',
      templateId: 'landing',
      location: { kind: 'picked', path: join(base, 'a') },
    });
    await rm(project.rootPath, { recursive: true });
    expect((await failure(projects.open(project.id))).code).toBe('folder-missing');
  });

  it('fails with manifest-unusable when project.json is damaged', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'A', templateId: 'landing' });
    await writeFile(join(project.rootPath, 'project.json'), '[]');
    expect((await failure(projects.open(project.id))).code).toBe('manifest-unusable');
  });
});

describe('projects rootOf', () => {
  it('returns the root without saving the index or moving the project in the list', async () => {
    const projects = host();
    const first = await projects.create({ name: 'First', templateId: 'landing' });
    await projects.create({ name: 'Second', templateId: 'landing' });
    const index = join(configDir, 'projects.json');
    const before = await readFile(index, 'utf8');
    expect(await projects.rootOf(first.project.id)).toBe(first.project.rootPath);
    expect(await readFile(index, 'utf8')).toBe(before);
    expect((await projects.list()).map((entry) => entry.name)).toEqual(['Second', 'First']);
  });

  it('fails like open for an unknown id and a damaged manifest', async () => {
    const projects = host();
    expect((await failure(projects.rootOf('nope'))).code).toBe('unknown-project');
    const { project } = await projects.create({ name: 'A', templateId: 'landing' });
    await writeFile(join(project.rootPath, 'project.json'), '[]');
    expect((await failure(projects.rootOf(project.id))).code).toBe('manifest-unusable');
  });
});

describe('projects.rename', () => {
  it('renames the manifest and the index but not the folder', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'Old', templateId: 'landing' });
    const renamed = await projects.rename(project.id, '  New name  ');
    expect(renamed.manifest.name).toBe('New name');
    expect(renamed.project.rootPath).toBe(project.rootPath);
    const onDisk: unknown = JSON.parse(
      await readFile(join(project.rootPath, 'project.json'), 'utf8'),
    );
    expect(onDisk).toMatchObject({ name: 'New name' });
    expect(await projects.list()).toEqual([expect.objectContaining({ name: 'New name' })]);
  });

  it('refuses a blank name and leaves the manifest alone', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'Old', templateId: 'landing' });
    expect((await failure(projects.rename(project.id, ' '))).code).toBe('invalid-input');
    const onDisk: unknown = JSON.parse(
      await readFile(join(project.rootPath, 'project.json'), 'utf8'),
    );
    expect(onDisk).toMatchObject({ name: 'Old' });
  });

  it('refuses a project whose folder is gone', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'Old', templateId: 'landing' });
    await rm(project.rootPath, { recursive: true });
    expect((await failure(projects.rename(project.id, 'New'))).code).toBe('folder-missing');
    expect(await readdir(dirname(project.rootPath))).toEqual([]);
  });
});

describe('projects.remove', () => {
  it('forgets the project, keeps its folder, and a scan does not bring it back', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'A', templateId: 'landing' });
    await projects.remove(project.id);
    expect(await projects.list()).toEqual([]);
    expect(await readFile(join(project.rootPath, 'project.json'), 'utf8')).toContain('"A"');
    expect(await host().list()).toEqual([]);
    expect((await failure(projects.open(project.id))).code).toBe('unknown-project');
  });

  it('forgets a project whose folder is gone', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'A', templateId: 'landing' });
    await rm(project.rootPath, { recursive: true });
    await projects.remove(project.id);
    expect(await projects.list()).toEqual([]);
  });

  it('fails with unknown-project for an id it never saw', async () => {
    expect((await failure(host().remove('nope'))).code).toBe('unknown-project');
  });

  it('deletes the project transcripts and still forgets it when that fails', async () => {
    const removed: string[] = [];
    const projects = host({
      removeTranscripts: (root) => {
        removed.push(root);
        return Promise.resolve();
      },
    });
    const { project } = await projects.create({ name: 'A', templateId: 'landing' });
    await projects.remove(project.id);
    expect(removed).toEqual([project.rootPath]);

    const failing = host({ removeTranscripts: () => Promise.reject(new Error('locked')) });
    const { project: other } = await failing.create({ name: 'B', templateId: 'landing' });
    await failing.remove(other.id);
    expect(await failing.list()).toEqual([]);
  });
});

describe('projects.remove and other projects transcripts', () => {
  it('leaves a folder that now holds another project, and a network root, alone', async () => {
    const removed: string[] = [];
    const removeTranscripts = (root: string) => {
      removed.push(root);
      return Promise.resolve();
    };
    const projects = host({ removeTranscripts });
    const picked = join(base, 'picked');
    const { project } = await projects.create({
      name: 'A',
      templateId: 'landing',
      location: { kind: 'picked', path: picked },
    });
    const raw = JSON.parse(await readFile(join(picked, 'project.json'), 'utf8')) as object;
    await writeFile(join(picked, 'project.json'), JSON.stringify({ ...raw, id: 'other' }));
    await projects.remove(project.id);
    expect(removed).toEqual([]);

    const share = process.platform === 'win32' ? '\\\\nas\\share\\net' : 'C:\\mapped';
    await mkdir(configDir, { recursive: true });
    await writeFile(
      join(configDir, RECENTS_FILE),
      JSON.stringify({
        version: 1,
        projects: [
          { id: 'net', rootPath: share, name: 'Net', lastOpenedAt: '2026-12-03T09:00:00.000Z' },
        ],
        forgotten: [],
      }),
    );
    await host({ removeTranscripts }).remove('net');
    expect(removed).toEqual([]);
  });
});

describe('projects.locate and projects.saveSession', () => {
  it('finds a project folder and saves the provider session in its manifest', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'A', templateId: 'landing' });
    const located = await projects.locate(project.id);
    expect(located.rootPath).toBe(project.rootPath);
    expect(located.manifest.sessionId).toBeNull();

    await projects.saveSession(project.id, 'sdk-session-1');
    const read = await readProjectManifest(project.rootPath);
    expect(read.ok && read.manifest.sessionId).toBe('sdk-session-1');
    expect((await projects.locate(project.id)).manifest.sessionId).toBe('sdk-session-1');
  });

  it('fails with unknown-project for an id it never saw', async () => {
    expect((await failure(host().locate('nope'))).code).toBe('unknown-project');
    expect((await failure(host().saveSession('nope', 'x'))).code).toBe('unknown-project');
  });
});

describe('projects the index does not know', () => {
  const pickedIn = (projects: ProjectsHost, path: string) =>
    projects.create({ name: 'Evil', templateId: 'landing', location: { kind: 'picked', path } });

  it('refuses a picked folder inside a removed project', async () => {
    const projects = host();
    const { project } = await projects.create({ name: 'Alpha', templateId: 'landing' });
    await projects.remove(project.id);
    const error = await failure(pickedIn(projects, join(project.rootPath, 'app', 'evil')));
    expect(error.code).toBe('unsafe-location');
    expect(await readdir(join(project.rootPath, 'app'))).toEqual(['index.html']);
  });

  it('refuses a picked folder inside a project after the index was deleted', async () => {
    const { project } = await host().create({
      name: 'Beta',
      templateId: 'landing',
      location: { kind: 'picked', path: join(base, 'beta') },
    });
    await rm(join(configDir, RECENTS_FILE));
    const error = await failure(pickedIn(host(), join(project.rootPath, '.frisket', 'x')));
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses a picked folder inside a project folder copied in from elsewhere', async () => {
    const copied = join(base, 'copied');
    await mkdir(join(copied, '.frisket'), { recursive: true });
    const error = await failure(pickedIn(host(), join(copied, 'deep', 'evil')));
    expect(error.code).toBe('unsafe-location');
    expect(await readdir(copied)).toEqual(['.frisket']);
  });

  it('refuses a picked folder under a forgotten project that has only its manifest', async () => {
    const projects = host();
    const { project } = await projects.create({
      name: 'Bare',
      templateId: 'landing',
      location: { kind: 'picked', path: join(base, 'bare') },
    });
    await rm(join(project.rootPath, '.frisket'), { recursive: true });
    await projects.remove(project.id);
    const error = await failure(pickedIn(projects, join(project.rootPath, 'app', 'evil')));
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses a picked folder under a project a newer Frisket wrote', async () => {
    const newer = join(base, 'newer');
    await mkdir(newer);
    await writeFile(join(newer, 'project.json'), '{ "version": 99 }');
    const error = await failure(pickedIn(host(), join(newer, 'app')));
    expect(error.code).toBe('unsafe-location');
    expect(await readdir(newer)).toEqual(['project.json']);
  });

  it('refuses a projects folder inside a removed project', async () => {
    const projects = host();
    const { project } = await projects.create({
      name: 'Alpha',
      templateId: 'landing',
      location: { kind: 'picked', path: join(base, 'alpha') },
    });
    await projects.remove(project.id);
    const error = await failure(projects.checkProjectsFolder(join(project.rootPath, 'app')));
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses the home folder and a filesystem root as the projects folder', async () => {
    for (const folder of [home, parse(base).root]) {
      expect((await failure(host().checkProjectsFolder(folder))).code).toBe('unsafe-location');
    }
  });
});

describe('real paths that lead to a network share', () => {
  // What the native realpath does to a mapped drive on Windows: it returns the UNC path.
  const share = process.platform === 'win32' ? '\\\\nas\\share\\mapped' : 'C:\\mapped';

  it('refuses a picked folder whose real path is a network path, touching nothing', async () => {
    const mapped = join(base, 'mapped');
    await mkdir(mapped);
    const nativeLike = (path: string) =>
      path.startsWith(mapped) ? Promise.resolve(share) : realpath(path);
    const error = await failure(
      host({ realpath: nativeLike }).create({
        name: 'A',
        templateId: 'landing',
        location: { kind: 'picked', path: join(mapped, 'brand') },
      }),
    );
    expect(error.code).toBe('unsafe-location');
    expect(await readdir(mapped)).toEqual([]);
  });

  it('never reads the manifest of a recents entry on a network path', async () => {
    await mkdir(configDir, { recursive: true });
    await writeFile(
      join(configDir, RECENTS_FILE),
      JSON.stringify({
        version: 1,
        projects: [
          { id: 'net', rootPath: share, name: 'Net', lastOpenedAt: '2026-12-03T09:00:00.000Z' },
        ],
        forgotten: [],
      }),
    );
    const read: string[] = [];
    const projects = host({
      readManifest: (root) => {
        read.push(root);
        return readProjectManifest(root);
      },
    });
    expect(await projects.list()).toEqual([
      expect.objectContaining({ id: 'net', status: 'unavailable', reason: 'folder-missing' }),
    ]);
    expect(read).not.toContain(share);
  });
});

describe('the real landing template', () => {
  it('creates a project end to end with the templates package', async () => {
    const projects = host({ templates: { find: findTemplate, write: writeTemplate } });
    const { project, manifest } = await projects.create({
      name: 'Café Ledgerly',
      templateId: 'landing',
    });
    expect(ProjectManifestSchema.parse(manifest)).toEqual(manifest);
    const pkg = JSON.parse(
      await readFile(join(project.rootPath, 'app', 'package.json'), 'utf8'),
    ) as {
      name: string;
    };
    expect(pkg.name).toBe('cafe-ledgerly');
    expect(await readFile(join(project.rootPath, 'app', 'index.html'), 'utf8')).toContain(
      'Café Ledgerly',
    );
    expect(gitDirs).toEqual([project.rootPath]);
    const onDisk: unknown = JSON.parse(
      await readFile(join(project.rootPath, 'project.json'), 'utf8'),
    );
    expect(onDisk).toEqual(manifest);
  });

  it('refuses an unknown template id', async () => {
    const projects = host({ templates: { find: findTemplate, write: writeTemplate } });
    expect((await failure(projects.create({ name: 'A', templateId: 'nope' }))).code).toBe(
      'invalid-input',
    );
  });

  it('sends a writer failure as template-failed with its code and no path', async () => {
    const logs: string[] = [];
    const projects = host({
      log: (line) => logs.push(line),
      templates: {
        find: findTemplate,
        write: () =>
          Promise.resolve({
            ok: false,
            code: 'folder-changed',
            message: `${base} changed while the template was being written`,
            leftFiles: ['index.html', 'src/App.tsx'],
          }),
      },
    });
    const error = await failure(projects.create({ name: 'A', templateId: 'landing' }));
    expect(error.code).toBe('template-failed');
    expect(error.message).toContain('folder-changed');
    expect(logs.some((line) => line.includes('folder-changed), 2 files left'))).toBe(true);
    expect(await readdir(projectsFolder)).toEqual([]);
  });
});

describe('templates from a resource folder', () => {
  const realPackage = { find: findTemplate, write: writeTemplate };

  it('reads the template files from <dir>/<id> instead of the repository', async () => {
    const resources = join(base, 'Resources', 'templates');
    const landing = findTemplate('landing');
    if (landing === null) throw new Error('the landing template is missing');
    await cp(templateSourceRoot(landing), join(resources, 'landing'), { recursive: true });
    // A marker only the copy has proves the writer read the resource folder.
    const appFile = join(resources, 'landing', 'src', 'App.tsx');
    await writeFile(appFile, `${await readFile(appFile, 'utf8')}\n// from the resource folder\n`);
    const projects = host({
      templates: createTemplateWriter(realPackage, { kind: 'folder', dir: resources }),
    });
    const { project } = await projects.create({ name: 'Bundled', templateId: 'landing' });
    expect(await readFile(join(project.rootPath, 'app', 'src', 'App.tsx'), 'utf8')).toContain(
      '// from the resource folder',
    );
  });

  it('fails with templates-missing before claiming a folder when the folder is gone', async () => {
    const logs: string[] = [];
    const missing = join(base, 'Resources', 'templates');
    const projects = host({
      log: (line) => logs.push(line),
      templates: createTemplateWriter(realPackage, { kind: 'folder', dir: missing }),
    });
    const error = await failure(projects.create({ name: 'A', templateId: 'landing' }));
    expect(error.code).toBe('templates-missing');
    expect(gitDirs).toEqual([]);
    expect(await readdir(projectsFolder)).toEqual([]);
    expect(
      logs.some(
        (line) =>
          line.includes('template landing is not available') &&
          line.includes(join(missing, 'landing')),
      ),
    ).toBe(true);
  });

  it('fails with templates-missing when the variable is not an absolute path', async () => {
    const projects = host({
      templates: createTemplateWriter(realPackage, {
        kind: 'invalid',
        reason: 'FRISKET_TEMPLATES_DIR is not an absolute path: templates',
      }),
    });
    const error = await failure(projects.create({ name: 'A', templateId: 'landing' }));
    expect(error.code).toBe('templates-missing');
    expect(await readdir(projectsFolder)).toEqual([]);
  });
});

describe('aliases a realpath can miss', () => {
  /** A realpath that leaves links alone: the guards must not depend on the spelling it returns. */
  const keepsLinks = async (path: string): Promise<string> => {
    await stat(path);
    return path;
  };
  const pickedAt = (projects: ProjectsHost, path: string) =>
    projects.create({ name: 'A', templateId: 'landing', location: { kind: 'picked', path } });

  it('refuses the home folder through a link as the projects folder', async () => {
    const link = join(base, 'home-link');
    await linkDir(home, link);
    const error = await failure(host({ realpath: keepsLinks }).checkProjectsFolder(link));
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses a picked location that is the empty projects folder through a link', async () => {
    const link = join(base, 'projects-link');
    await linkDir(projectsFolder, link);
    const error = await failure(pickedAt(host({ realpath: keepsLinks }), link));
    expect(error.code).toBe('unsafe-location');
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('refuses a folder nested in the projects folder through a link', async () => {
    const link = join(base, 'projects-link');
    await linkDir(projectsFolder, link);
    const error = await failure(
      pickedAt(host({ realpath: keepsLinks }), join(link, 'group', 'evil')),
    );
    expect(error.code).toBe('unsafe-location');
    expect(await readdir(projectsFolder)).toEqual([]);
  });

  it('refuses a parent of the projects folder through a link', async () => {
    const link = join(base, 'base-link');
    await linkDir(base, link);
    const error = await failure(pickedAt(host({ realpath: keepsLinks }), link));
    expect(error.code).toBe('unsafe-location');
  });

  it('still allows a direct new child of the projects folder through a link', async () => {
    const link = join(base, 'projects-link');
    await linkDir(projectsFolder, link);
    const { project } = await pickedAt(host({ realpath: keepsLinks }), join(link, 'brand'));
    expect(project.rootPath).toBe(join(link, 'brand'));
  });

  it('refuses the filesystem root through a link as the projects folder', async () => {
    const link = join(base, 'root-link');
    await linkDir(parse(base).root, link);
    const error = await failure(host({ realpath: keepsLinks }).checkProjectsFolder(link));
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses the filesystem root through a link as a picked location', async () => {
    const link = join(base, 'root-link');
    await linkDir(parse(base).root, link);
    settings = { ...settings, projectsFolder: null };
    const error = await failure(pickedAt(host({ realpath: keepsLinks }), link));
    expect(error.code).toBe('unsafe-location');
  });

  it('refuses the home folder through a link as a picked location', async () => {
    const link = join(base, 'home-link');
    await linkDir(home, link);
    settings = { ...settings, projectsFolder: null };
    const error = await failure(pickedAt(host({ realpath: keepsLinks }), link));
    expect(error.code).toBe('unsafe-location');
    expect(await readdir(home)).toEqual([]);
  });

  describe('a known project with no markers left', () => {
    /** A project the index knows whose folder no longer looks like a project on disk. */
    async function bareKnownProject(): Promise<{ projects: ProjectsHost; link: string }> {
      const projects = host({ realpath: keepsLinks });
      const { project } = await projects.create({
        name: 'Known',
        templateId: 'landing',
        location: { kind: 'picked', path: join(base, 'known') },
      });
      await rm(join(project.rootPath, '.frisket'), { recursive: true });
      await writeFile(join(project.rootPath, 'project.json'), 'not json');
      const link = join(base, 'known-link');
      await linkDir(project.rootPath, link);
      return { projects, link };
    }

    it('refuses a projects folder inside it through a link', async () => {
      const { projects, link } = await bareKnownProject();
      const error = await failure(projects.checkProjectsFolder(join(link, 'app')));
      expect(error.code).toBe('unsafe-location');
    });

    it('refuses a picked location inside it through a link', async () => {
      const { projects, link } = await bareKnownProject();
      const error = await failure(pickedAt(projects, join(link, 'app', 'nested')));
      expect(error.code).toBe('unsafe-location');
      expect(await readdir(join(link, 'app'))).toEqual(['index.html']);
    });
  });

  describe.runIf(process.platform === 'darwin')('Unicode spellings on macOS', () => {
    // Node's JavaScript realpath keeps the spelling it was given; APFS finds the folder anyway.
    const jsRealpath = promisify(realpathCallback);
    const nfd = (path: string): string => path.normalize('NFD');

    it('refuses the home folder spelled in NFD as the projects folder', async () => {
      const cafeHome = join(base, 'Café home');
      await mkdir(cafeHome);
      const projects = host({ realpath: jsRealpath, home: cafeHome });
      const error = await failure(projects.checkProjectsFolder(nfd(cafeHome)));
      expect(error.code).toBe('unsafe-location');
    });

    it('refuses a picked location that is the projects folder spelled in NFD', async () => {
      const cafeProjects = join(base, 'Café projects');
      await mkdir(cafeProjects);
      settings = { ...settings, projectsFolder: cafeProjects };
      const error = await failure(pickedAt(host({ realpath: jsRealpath }), nfd(cafeProjects)));
      expect(error.code).toBe('unsafe-location');
      expect(await readdir(cafeProjects)).toEqual([]);
    });
  });
});

describe('a dangling link as the picked location', () => {
  it('is a typed error with no path, and nothing is created', async () => {
    const gone = join(base, 'gone');
    await mkdir(gone);
    const link = join(base, 'dangling');
    await linkDir(gone, link);
    await rm(gone, { recursive: true });
    const error = await failure(
      host().create({ name: 'A', templateId: 'landing', location: { kind: 'picked', path: link } }),
    );
    expect(error.code).toBe('not-empty');
    expect(error.message).toContain('ENOENT');
    expect(await readdir(base)).not.toContain('gone');
  });
});
