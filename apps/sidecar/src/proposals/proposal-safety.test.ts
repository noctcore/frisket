import { createProjectManifest } from '@frisket/core';
import type { ProviderSession } from '@frisket/providers';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDevServers } from '../devserver/dev-servers.ts';
import { createGrantStore } from '../grants/grant-store.ts';
import { createHandlers, type SessionHost } from '../handlers.ts';
import { memorySettings } from '../settings/memory-settings.ts';
import { DEFAULT_SETTINGS } from '@frisket/contracts';
import { stubProjects } from '../projects/stub-projects.ts';
import {
  createGitPlumbing,
  GitError,
  type GitCommandOptions,
  type GitPlumbing,
} from '../projects/git.ts';
import { createProposalStore, type ProposalProject } from './proposal-store.ts';
import { createTurnProposals, type TurnProposals } from './turn-proposals.ts';

const unusedDevServers = () =>
  createDevServers({
    projectRoot: () => Promise.reject(new Error('unused')),
    emit: () => undefined,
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
const posix = process.platform !== 'win32';

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const gitIn = (dir: string, args: string[]): string =>
  execFileSync('git', args, { cwd: dir, env: { ...process.env, ...IDENTITY } }).toString('utf8');

async function treeOf(dir: string, prefix = ''): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (path === '.git' || path === '.frisket') continue;
    if (entry.isDirectory()) {
      files.set(`${path}/`, Buffer.alloc(0));
      for (const [inner, bytes] of await treeOf(dir, path)) files.set(inner, bytes);
    } else if (entry.isSymbolicLink()) {
      files.set(path, Buffer.from(`link`));
    } else {
      files.set(path, await readFile(join(dir, ...path.split('/'))));
    }
  }
  return files;
}

/** The real plumbing, failing the calls `fails` picks (once each when `once`). */
function faulty(
  fails: (args: readonly string[], options?: GitCommandOptions) => boolean,
  failure: () => Error = () => new GitError('git-failed', 'injected'),
): GitPlumbing & { armed: boolean } {
  const real = createGitPlumbing();
  const plumbing = {
    armed: true,
    run: (cwd: string, args: readonly string[], options?: GitCommandOptions) =>
      plumbing.armed && fails(args, options)
        ? ((plumbing.armed = false), Promise.reject(failure()))
        : real.run(cwd, args, options),
    toFile: (...call: Parameters<GitPlumbing['toFile']>) =>
      plumbing.armed && fails(call[1])
        ? ((plumbing.armed = false), Promise.reject(failure()))
        : real.toFile(...call),
  };
  return plumbing;
}

describe.runIf(hasGit)('proposal safety on a real git repository', () => {
  let base: string;
  let root: string;
  let outside: string;
  let project: ProposalProject;
  const now = () => new Date('2026-12-19T10:00:00Z');
  const store = (git: GitPlumbing = createGitPlumbing(), platform?: NodeJS.Platform) =>
    createProposalStore({ git, now, ...(platform === undefined ? {} : { platform }) });

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'frisket safety '));
    root = join(base, 'project');
    outside = join(base, 'outside');
    await mkdir(join(root, 'app', 'src'), { recursive: true });
    await mkdir(outside);
    await writeFile(join(outside, 'key'), 'SECRET OUTSIDE\n');
    gitIn(root, ['init', '--quiet']);
    await writeFile(join(root, 'app', 'src', 'hero.tsx'), 'export const Hero = 1;\n');
    await writeFile(join(root, 'app', 'src', 'footer.tsx'), 'export const Footer = 1;\n');
    await writeFile(join(root, '.gitignore'), 'node_modules/\n.env\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '--quiet', '-m', 'initial']);
    project = { id: 'project-1', root };
  });

  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  async function turn(edit: () => Promise<void>, proposals = store()) {
    const id = await proposals.beginTurn(project, 'Make the hero bolder');
    await edit();
    const proposal = await proposals.finishTurn(project, id);
    if (proposal === null) throw new Error('expected a proposal');
    return proposal;
  }

  const editHero = () =>
    writeFile(join(root, 'app', 'src', 'hero.tsx'), 'export const Hero = 2;\n');

  it('refuses to discard or compare over a file changed after the turn (F1)', async () => {
    const proposal = await turn(editHero);
    await writeFile(join(root, 'app', 'src', 'hero.tsx'), 'my own edit\n');
    await expect(store().discard(project, proposal.id)).rejects.toMatchObject({
      code: 'proposal-conflict',
      message: expect.stringContaining('app/src/hero.tsx') as unknown,
    });
    await expect(store().compare(project, proposal.id, 'pre-turn')).rejects.toMatchObject({
      code: 'proposal-conflict',
    });
    expect(await readFile(join(root, 'app', 'src', 'hero.tsx'), 'utf8')).toBe('my own edit\n');
    // Putting the proposed bytes back lets the discard through.
    await editHero();
    await store().discard(project, proposal.id);
    expect(await readFile(join(root, 'app', 'src', 'hero.tsx'), 'utf8')).toBe(
      'export const Hero = 1;\n',
    );
  });

  it('refuses Apply when a commit after the turn touched the same file (F7)', async () => {
    const proposal = await turn(editHero);
    await writeFile(join(root, 'app', 'src', 'hero.tsx'), 'export const Hero = 3;\n');
    gitIn(root, ['commit', '--quiet', '-am', 'someone else']);
    await editHero();
    await expect(store().apply(project, proposal.id)).rejects.toMatchObject({
      code: 'proposal-conflict',
      message: expect.stringContaining('app/src/hero.tsx') as unknown,
    });
  });

  it('refuses Apply over staged changes but not over a commit on other files (F7)', async () => {
    const proposal = await turn(editHero);
    await writeFile(join(root, 'other.md'), 'other\n');
    gitIn(root, ['add', 'other.md']);
    gitIn(root, ['commit', '--quiet', '-m', 'unrelated']);
    gitIn(root, ['add', 'app/src/hero.tsx']);
    await expect(store().apply(project, proposal.id)).rejects.toMatchObject({
      code: 'proposal-conflict',
      message: expect.stringContaining('staged') as unknown,
    });
    gitIn(root, ['reset', '--quiet']);
    const { commit } = await store().apply(project, proposal.id);
    expect(gitIn(root, ['log', '-1', '--format=%s', commit]).trim()).toBe(
      'Apply proposal: Make the hero bolder',
    );
  });

  it('keeps a file the pre-turn rules ignore out when the turn un-ignores it (F2)', async () => {
    await writeFile(join(root, '.env'), 'TOKEN=very-secret\n');
    const before = await treeOf(root);
    const proposal = await turn(async () => {
      await writeFile(join(root, '.gitignore'), 'node_modules/\n');
      await editHero();
    });
    expect(proposal.files.map(({ path }) => path)).toEqual(['.gitignore', 'app/src/hero.tsx']);
    expect(proposal.patch).not.toContain('very-secret');
    expect(proposal.changesIgnoreRules).toBe(true);
    await store().discard(project, proposal.id);
    expect(await treeOf(root)).toEqual(before);
  });

  it('keeps pre-turn files and adds new ones when the turn ignores a folder (F2)', async () => {
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'assets', 'logo.svg'), '<svg/>\n');
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), 'ignored\n');
    const before = await treeOf(root);
    const proposal = await turn(async () => {
      await writeFile(join(root, '.gitignore'), 'node_modules/\n.env\nassets/\n');
      await writeFile(join(root, 'assets', 'hero.svg'), '<svg id="hero"/>\n');
    });
    expect(proposal.files).toEqual([
      { path: '.gitignore', change: 'modified' },
      { path: 'assets/hero.svg', change: 'added' },
    ]);
    expect(proposal.changesIgnoreRules).toBe(true);
    await store().discard(project, proposal.id);
    expect(await treeOf(root)).toEqual(before);
  });

  it('keeps a tracked file the rules ignore when the turn untracks it (F2)', async () => {
    await mkdir(join(root, 'vendor'));
    await writeFile(join(root, 'vendor', 'lib.js'), 'vendored\n');
    await writeFile(join(root, '.gitignore'), 'node_modules/\n.env\nvendor/\n');
    gitIn(root, ['add', '-f', '.gitignore', 'vendor/lib.js']);
    gitIn(root, ['commit', '--quiet', '-m', 'vendor']);
    const proposal = await turn(async () => {
      gitIn(root, ['rm', '--cached', '--quiet', 'vendor/lib.js']);
      await editHero();
    });
    // Untracking changes nothing on disk, so the file is not a deletion in the proposal.
    expect(proposal.files).toEqual([{ path: 'app/src/hero.tsx', change: 'modified' }]);
  });

  it.runIf(posix)('hashes names that start with a quote as they are (F3)', async () => {
    const tricky = '"..\\057outside\\057key';
    await writeFile(join(root, tricky), 'inside\n');
    await writeFile(join(root, '"x'), 'quote\n');
    const before = await treeOf(root);
    const proposal = await turn(async () => {
      await writeFile(join(root, tricky), 'inside, edited\n');
      await writeFile(join(root, '"x'), 'quote, edited\n');
    });
    expect(proposal.files.map(({ path }) => path).sort()).toEqual(['"x', tricky].sort());
    expect(proposal.patch).toContain('+inside, edited');
    expect(proposal.patch).not.toContain('SECRET OUTSIDE');
    await store().discard(project, proposal.id);
    expect(await treeOf(root)).toEqual(before);
    expect(await readFile(join(outside, 'key'), 'utf8')).toBe('SECRET OUTSIDE\n');
  });

  it.runIf(posix)(
    'takes a folder replaced by a link as the link, never its target (F4)',
    async () => {
      // A file outside with the name of a tracked one: read through the link it would leak.
      await writeFile(join(outside, 'hero.tsx'), 'SECRET OUTSIDE HERO\n');
      const before = await treeOf(root);
      const proposal = await turn(async () => {
        await rm(join(root, 'app', 'src'), { recursive: true });
        await symlink(outside, join(root, 'app', 'src'));
      });
      expect(proposal.files).toEqual([
        { path: 'app/src', change: 'added' },
        { path: 'app/src/footer.tsx', change: 'deleted' },
        { path: 'app/src/hero.tsx', change: 'deleted' },
      ]);
      expect(proposal.patch).not.toContain('SECRET OUTSIDE');
      await store().discard(project, proposal.id);
      expect(await treeOf(root)).toEqual(before);
      expect((await readdir(outside)).sort()).toEqual(['hero.tsx', 'key']);
    },
  );

  it.runIf(posix)('refuses a .frisket or proposals folder that is a link (F5)', async () => {
    await symlink(outside, join(root, '.frisket'));
    await expect(store().beginTurn(project, 'Go')).rejects.toMatchObject({
      code: 'unsafe-location',
    });
    await rm(join(root, '.frisket'));
    await mkdir(join(root, '.frisket'));
    // A planted "proposal" outside the project, reached through a linked proposals folder.
    const planted = join(outside, '0e1f2a3b-0000-4000-8000-000000000000');
    await mkdir(planted);
    await writeFile(join(planted, 'keep.txt'), 'outside\n');
    await symlink(outside, join(root, '.frisket', 'proposals'));
    await expect(store().recover(project, new Set())).rejects.toMatchObject({
      code: 'unsafe-location',
    });
    await expect(store().list(project)).rejects.toMatchObject({ code: 'unsafe-location' });
    expect(await readFile(join(planted, 'keep.txt'), 'utf8')).toBe('outside\n');
  });

  it('keeps a failed capture as a failed proposal that discards back (F6)', async () => {
    const before = await treeOf(root);
    const git = faulty((args) => args[0] === 'diff-tree' && args[1] === '-p');
    const proposals = store(git);
    const id = await proposals.beginTurn(project, 'Fails to capture');
    await editHero();
    // Past the slack for coarse file times, so the agent's edit is not taken for a later one.
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    await expect(proposals.finishTurn(project, id)).rejects.toThrow('injected');
    const [failed] = await proposals.list(project);
    expect(failed).toMatchObject({ id, status: 'failed', files: [] });
    await expect(proposals.beginTurn(project, 'Next')).rejects.toMatchObject({
      code: 'proposal-pending',
    });
    await proposals.discard(project, id);
    expect(await treeOf(root)).toEqual(before);
    expect(await proposals.list(project)).toEqual([]);
  });

  it('caps a huge patch and streams a big file back on discard (F6)', async () => {
    // Incompressible bytes, so the binary patch is larger than the cap.
    const big = randomBytes(17 * 1024 * 1024);
    await writeFile(join(root, 'video.bin'), big);
    gitIn(root, ['add', 'video.bin']);
    gitIn(root, ['commit', '--quiet', '-m', 'video']);
    const proposal = await turn(async () => {
      await rm(join(root, 'video.bin'));
      await editHero();
    });
    expect(proposal.patchTruncated).toBe(true);
    expect(proposal.files).toHaveLength(2);
    expect(proposal.patch.length).toBeLessThanOrEqual(512 * 1024);
    const stored = join(root, '.frisket', 'proposals', proposal.id, 'changes.patch');
    expect((await stat(stored)).size).toBeLessThanOrEqual(8 * 1024 * 1024);
    await store().discard(project, proposal.id);
    expect((await readFile(join(root, 'video.bin'))).equals(big)).toBe(true);
  }, 60_000);

  it('finishes a Compare cut short instead of leaving a half switched tree (F8)', async () => {
    await writeFile(join(root, 'app', 'src', 'footer.tsx'), 'export const Footer = 1;\n');
    const proposal = await turn(async () => {
      await editHero();
      await writeFile(join(root, 'app', 'src', 'new.tsx'), 'export {};\n');
    });
    const proposed = await treeOf(root);
    const git = faulty((args) => args[0] === 'cat-file' && args[1] === '--batch');
    await expect(store(git).compare(project, proposal.id, 'pre-turn')).rejects.toThrow();
    const [half] = await store().list(project);
    expect(half?.view).toBe('switching');
    await store().compare(project, proposal.id, 'proposed');
    expect(await treeOf(root)).toEqual(proposed);
  });

  it('names a slow signing step when the commit times out (F11)', async () => {
    const proposal = await turn(editHero);
    const timedOut = Object.assign(new GitError('git-failed', 'git commit-tree did not finish'), {
      timedOut: true,
    });
    const git = faulty(
      (args) => args[0] === 'commit-tree',
      () => timedOut,
    );
    await expect(store(git).apply(project, proposal.id)).rejects.toThrow('signing prompt');
  });

  it('leaves the shared git folder of a linked worktree alone (F13)', async () => {
    const worktree = join(base, 'worktree');
    gitIn(root, ['worktree', 'add', '--quiet', worktree]);
    const exclude = join(root, '.git', 'info', 'exclude');
    const shared = await readFile(exclude, 'utf8').catch(() => '');
    const linked = { id: 'project-2', root: worktree };
    const proposals = store();
    const id = await proposals.beginTurn(linked, 'In a worktree');
    await writeFile(join(worktree, 'app', 'src', 'hero.tsx'), 'export const Hero = 9;\n');
    const proposal = await proposals.finishTurn(linked, id);
    expect(proposal?.files).toEqual([{ path: 'app/src/hero.tsx', change: 'modified' }]);
    expect(await readFile(exclude, 'utf8').catch(() => '')).toBe(shared);
  });

  it('keeps a folder that existed before the turn when discarding (F13)', async () => {
    await mkdir(join(root, 'app', 'empty'));
    const proposal = await turn(() => writeFile(join(root, 'app', 'empty', 'new.tsx'), 'x\n'));
    await store().discard(project, proposal.id);
    expect((await stat(join(root, 'app', 'empty'))).isDirectory()).toBe(true);
    const made = await turn(async () => {
      await mkdir(join(root, 'app', 'made'));
      await writeFile(join(root, 'app', 'made', 'new.tsx'), 'x\n');
    });
    await store().discard(project, made.id);
    await expect(lstat(join(root, 'app', 'made'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('finishes an Apply cut short after HEAD moved, without a second commit (F13)', async () => {
    const proposal = await turn(editHero);
    const count = () => Number(gitIn(root, ['rev-list', '--count', 'HEAD']).trim());
    const before = count();
    const git = faulty(
      (args, options) => args[0] === 'update-index' && options?.env?.GIT_INDEX_FILE === undefined,
    );
    await expect(store(git).apply(project, proposal.id)).rejects.toThrow('injected');
    expect(count()).toBe(before + 1);
    const { commit } = await store().apply(project, proposal.id);
    expect(count()).toBe(before + 1);
    expect(gitIn(root, ['rev-parse', 'HEAD']).trim()).toBe(commit);
    expect(gitIn(root, ['status', '--porcelain']).trim()).toBe('');
  });

  it('keeps the index mode of a link checked out as a plain file on Windows (F14)', async () => {
    const target = gitIn(root, ['rev-parse', 'HEAD:app/src/hero.tsx']).trim();
    gitIn(root, ['update-index', '--add', '--cacheinfo', `120000,${target},app/link`]);
    gitIn(root, ['commit', '--quiet', '-m', 'a link']);
    await writeFile(join(root, 'app', 'link'), 'export const Hero = 1;\n');
    const proposals = store(createGitPlumbing(), 'win32');
    const id = await proposals.beginTurn(project, 'Point the link elsewhere');
    await writeFile(join(root, 'app', 'link'), 'app/src/footer.tsx');
    const proposal = await proposals.finishTurn(project, id);
    if (proposal === null) throw new Error('expected a proposal');
    const { commit } = await proposals.apply(project, proposal.id);
    expect(gitIn(root, ['ls-tree', commit, 'app/link']).split(' ')[0]).toBe('120000');
  });
});

describe.runIf(hasGit)('the handlers around proposals', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'frisket handlers '));
    gitIn(root, ['init', '--quiet']);
    await writeFile(join(root, 'index.html'), '<h1>Hi</h1>\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '--quiet', '-m', 'initial']);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('recovers a crashed turn as a pending proposal on projects.open (F12)', async () => {
    const created = createProjectManifest({
      id: 'project-1',
      name: 'Demo',
      providerId: 'claude',
      templateId: 'landing',
      now: '2026-12-19T10:00:00.000Z',
    });
    if (!created.ok) throw new Error(created.error.message);
    const summary = {
      status: 'available' as const,
      id: 'project-1',
      name: 'Demo',
      rootPath: root,
      stage: 'references' as const,
      createdAt: '2026-12-19T10:00:00.000Z',
      updatedAt: '2026-12-19T10:00:00.000Z',
      lastOpenedAt: '2026-12-19T10:00:00.000Z',
    };
    const projects = stubProjects({
      list: () => Promise.resolve([summary]),
      open: () => Promise.resolve({ project: summary, manifest: created.manifest }),
    });
    const proposalStore = createProposalStore({
      git: createGitPlumbing(),
      now: () => new Date('2026-12-19T10:00:00Z'),
    });
    // The crashed sidecar left a running marker and a changed file behind.
    await proposalStore.beginTurn({ id: 'project-1', root }, 'Crashed turn');
    await writeFile(join(root, 'index.html'), '<h1>Hello</h1>\n');
    const handlers = createHandlers(
      { registry: undefined as never, sessions: new Map(), onSessionEvent: () => undefined },
      memorySettings(DEFAULT_SETTINGS),
      projects,
      createGrantStore({ now: () => new Date() }),
      unusedDevServers(),
      undefined,
      createTurnProposals({ projects, store: proposalStore }),
    );
    // Before the open the marker is still running, so the store lists nothing.
    expect(await proposalStore.list({ id: 'project-1', root })).toEqual([]);
    await handlers['projects.open']({ projectId: 'project-1' });
    const [proposal] = await proposalStore.list({ id: 'project-1', root });
    expect(proposal).toMatchObject({
      status: 'pending',
      files: [{ path: 'index.html', change: 'modified' }],
    });
  });

  it('stops ending turns as proposals in a project being removed', async () => {
    const detached: string[] = [];
    const turns = {
      detachProject: (projectId: string) => detached.push(projectId),
    } as unknown as TurnProposals;
    const handlers = createHandlers(
      { registry: undefined as never, sessions: new Map(), onSessionEvent: () => undefined },
      memorySettings(DEFAULT_SETTINGS),
      { ...stubProjects(), remove: () => Promise.resolve() },
      createGrantStore({ now: () => new Date() }),
      unusedDevServers(),
      undefined,
      turns,
    );
    await handlers['projects.remove']({ projectId: 'project-1' });
    // Before the removal, and again after for a session that started in between.
    expect(detached).toEqual(['project-1', 'project-1']);
  });

  it('runs a detached project session turn without a proposal', async () => {
    const projects = {
      list: () =>
        Promise.resolve([
          {
            status: 'available' as const,
            id: 'project-1',
            name: 'Demo',
            rootPath: root,
            stage: 'references' as const,
            createdAt: '2026-12-19T10:00:00.000Z',
            updatedAt: '2026-12-19T10:00:00.000Z',
            lastOpenedAt: '2026-12-19T10:00:00.000Z',
          },
        ]),
    };
    const proposalStore = createProposalStore({ git: createGitPlumbing(), now: () => new Date() });
    const turns = createTurnProposals({ projects, store: proposalStore });
    await turns.attachSession('s1', root);
    turns.detachProject('project-1');
    let sent = 0;
    const session = {
      send: () => {
        sent += 1;
        return { turnId: 1, finished: new Promise(() => undefined) };
      },
      onEvent: () => () => undefined,
    } as unknown as ProviderSession;
    await turns.send('s1', session, 'After removal');
    expect(sent).toBe(1);
    // No marker was written, so the next turn is not refused.
    const here = { id: 'project-1', root };
    await proposalStore.abandonTurn(here, await proposalStore.beginTurn(here, 'Next'));
  });

  it('closes a new session when linking it to its project fails (F10)', async () => {
    let closed = 0;
    const session = {
      id: 'session-1',
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
      onEvent: () => () => undefined,
    } as unknown as ProviderSession;
    const host: SessionHost = {
      registry: {
        get: () => ({ startSession: () => Promise.resolve(session) }),
      } as never,
      sessions: new Map(),
      onSessionEvent: () => undefined,
    };
    const turns = {
      attachSession: () => Promise.reject(new Error('cannot link')),
    } as unknown as TurnProposals;
    const handlers = createHandlers(
      host,
      memorySettings(DEFAULT_SETTINGS),
      stubProjects(),
      createGrantStore({ now: () => new Date() }),
      unusedDevServers(),
      undefined,
      turns,
    );
    await expect(handlers['session.start']({ providerId: 'claude', cwd: root })).rejects.toThrow(
      'cannot link',
    );
    expect(closed).toBe(1);
    expect(host.sessions.size).toBe(0);
  });
});
