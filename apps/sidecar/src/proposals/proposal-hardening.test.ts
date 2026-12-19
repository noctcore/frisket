import type { ProviderSession, TurnHandle } from '@frisket/providers';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createGitPlumbing,
  GitError,
  type GitCommandOptions,
  type GitPlumbing,
} from '../projects/git.ts';
import { withDeadline } from './deadline.ts';
import { createProposalStore, type ProposalProject, scopedConfigKeys } from './proposal-store.ts';
import { createTurnProposals } from './turn-proposals.ts';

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
/** Root reads any file whatever its mode, so an unreadable file cannot be made in that case. */
const canMakeUnreadable = posix && process.getuid?.() !== 0;

const gitIn = (dir: string, args: string[]): string =>
  execFileSync('git', args, {
    cwd: dir,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).toString('utf8');

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** The real plumbing, failing the first call `fails` picks; records every call's input too. */
function wrapped(fails: (args: readonly string[]) => boolean = () => false) {
  const real = createGitPlumbing();
  const inputs: { args: readonly string[]; input: string }[] = [];
  let armed = true;
  const plumbing: GitPlumbing = {
    run: (cwd: string, args: readonly string[], options?: GitCommandOptions) => {
      inputs.push({ args, input: String(options?.input ?? '') });
      if (armed && fails(args)) {
        armed = false;
        return Promise.reject(new GitError('git-failed', 'injected'));
      }
      return real.run(cwd, args, options);
    },
    toFile: (...call: Parameters<GitPlumbing['toFile']>) => {
      if (armed && fails(call[1])) {
        armed = false;
        return Promise.reject(new GitError('git-failed', 'injected'));
      }
      return real.toFile(...call);
    },
  };
  return { plumbing, inputs };
}

describe.runIf(hasGit)('proposal hardening on a real git repository', () => {
  let base: string;
  let root: string;
  let outside: string;
  let project: ProposalProject;
  const store = (git: GitPlumbing = createGitPlumbing()) =>
    createProposalStore({ git, now: () => new Date('2026-12-19T10:00:00Z') });
  const hero = () => join(root, 'app', 'src', 'hero.tsx');
  const editHero = () => writeFile(hero(), 'export const Hero = 2;\n');

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'frisket hardening '));
    root = join(base, 'project');
    outside = join(base, 'outside');
    await mkdir(join(root, 'app', 'src'), { recursive: true });
    await mkdir(outside);
    await writeFile(join(outside, 'exclude'), 'outside\n');
    gitIn(root, ['init', '--quiet']);
    await writeFile(hero(), 'export const Hero = 1;\n');
    await writeFile(join(root, 'app', 'src', 'footer.tsx'), 'export const Footer = 1;\n');
    await writeFile(join(root, '.gitignore'), 'node_modules/\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '--quiet', '-m', 'initial']);
    project = { id: 'project-1', root };
  });

  afterEach(async () => {
    await chmod(join(root, 'app', 'src', 'footer.tsx'), 0o644).catch(() => undefined);
    await chmod(join(root, 'app', 'src', 'secret.tsx'), 0o644).catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });

  async function turn(edit: () => Promise<void>, proposals = store()) {
    const id = await proposals.beginTurn(project, 'Make the hero bolder');
    await edit();
    const proposal = await proposals.finishTurn(project, id);
    if (proposal === null) throw new Error('expected a proposal');
    return proposal;
  }

  async function failedTurn(edit: () => Promise<void>, wallClock?: () => Date) {
    const { plumbing } = wrapped((args) => args[0] === 'diff-tree' && args[1] === '-p');
    const proposals = createProposalStore({
      git: plumbing,
      now: () => new Date('2026-12-19T10:00:00Z'),
      ...(wallClock === undefined ? {} : { wallClock }),
    });
    const id = await proposals.beginTurn(project, 'Fails to capture');
    await edit();
    // Past the slack for coarse file times, so the agent's edit is not taken for a later one.
    await pause(2_100);
    await expect(proposals.finishTurn(project, id)).rejects.toThrow('injected');
    return id;
  }

  it('refuses to discard a failed proposal over a later edit unless told to overwrite (1)', async () => {
    const id = await failedTurn(editHero);
    await pause(50);
    await writeFile(hero(), 'my own edit after the turn\n');
    await expect(store().discard(project, id)).rejects.toMatchObject({
      code: 'proposal-conflict',
      message: expect.stringContaining('app/src/hero.tsx') as unknown,
    });
    expect(await readFile(hero(), 'utf8')).toBe('my own edit after the turn\n');
    await store().discard(project, id, { overwrite: true });
    expect(await readFile(hero(), 'utf8')).toBe('export const Hero = 1;\n');
    expect(await store().list(project)).toEqual([]);
  });

  it('discards a failed proposal with no later edit without overwrite (1)', async () => {
    const id = await failedTurn(editHero);
    await store().discard(project, id);
    expect(await readFile(hero(), 'utf8')).toBe('export const Hero = 1;\n');
  });

  it('overwrites later edits of a pending proposal only when told to (1)', async () => {
    const proposal = await turn(editHero);
    await writeFile(hero(), 'my own edit\n');
    await expect(store().discard(project, proposal.id)).rejects.toMatchObject({
      code: 'proposal-conflict',
    });
    await store().discard(project, proposal.id, { overwrite: true });
    expect(await readFile(hero(), 'utf8')).toBe('export const Hero = 1;\n');
  });

  it.runIf(canMakeUnreadable)(
    'names an unreadable file and still discards the failed turn (2)',
    async () => {
      const proposals = store();
      const id = await proposals.beginTurn(project, 'Locks two files');
      await writeFile(join(root, 'app', 'src', 'secret.tsx'), 'new\n');
      await chmod(join(root, 'app', 'src', 'secret.tsx'), 0o000);
      await writeFile(join(root, 'app', 'src', 'footer.tsx'), 'export const Footer = 2;\n');
      await chmod(join(root, 'app', 'src', 'footer.tsx'), 0o000);
      await pause(2_100);
      await expect(proposals.finishTurn(project, id)).rejects.toThrow(
        /cannot read app\/src\/(footer|secret)\.tsx and 1 more/,
      );
      const [failed] = await proposals.list(project);
      expect(failed?.status).toBe('failed');
      await proposals.discard(project, id);
      expect(await readFile(join(root, 'app', 'src', 'footer.tsx'), 'utf8')).toBe(
        'export const Footer = 1;\n',
      );
      expect(await readdir(join(root, 'app', 'src'))).not.toContain('secret.tsx');
    },
  );

  it.runIf(canMakeUnreadable)('names an unreadable file when a turn starts (2)', async () => {
    await chmod(join(root, 'app', 'src', 'footer.tsx'), 0o000);
    await expect(store().beginTurn(project, 'Go')).rejects.toThrow(
      'cannot read app/src/footer.tsx',
    );
  });

  describe('runs no program the repository config names (3)', () => {
    let markers: string;

    /** A shell script that leaves a marker when git runs it; `cat` passes filter input on. */
    async function script(name: string, passThrough = false): Promise<string> {
      const marker = join(markers, name).replaceAll('\\', '/');
      const path = join(base, 'scripts', name);
      await mkdir(join(base, 'scripts'), { recursive: true });
      await writeFile(
        path,
        `#!/bin/sh\necho ran > "${marker}"\n${passThrough ? 'cat\n' : 'exit 0\n'}`,
      );
      await chmod(path, 0o755);
      return path.replaceAll('\\', '/');
    }

    beforeEach(async () => {
      markers = join(base, 'markers');
      await mkdir(markers);
      gitIn(root, ['config', 'core.fsmonitor', await script('fsmonitor')]);
      gitIn(root, ['config', 'filter.mark.clean', `sh "${await script('clean', true)}"`]);
      gitIn(root, ['config', 'filter.mark.smudge', `sh "${await script('smudge', true)}"`]);
      gitIn(root, ['config', 'diff.mark.textconv', `sh "${await script('textconv', true)}"`]);
      gitIn(root, ['config', 'diff.mark.command', `sh "${await script('extdiff')}"`]);
      await writeFile(join(root, '.gitattributes'), '* filter=mark diff=mark\n');
    });

    async function everything(): Promise<void> {
      const proposal = await turn(editHero);
      await store().compare(project, proposal.id, 'pre-turn');
      await store().compare(project, proposal.id, 'proposed');
      await store().discard(project, proposal.id);
      const second = await turn(editHero);
      await store().apply(project, second.id);
    }

    it.each([
      ['in .git/hooks', false],
      ['in a core.hooksPath folder', true],
    ])('with hooks %s', async (_where, viaHooksPath) => {
      const hooks = viaHooksPath ? join(base, 'hooks') : join(root, '.git', 'hooks');
      await mkdir(hooks, { recursive: true });
      for (const hook of ['reference-transaction', 'post-index-change', 'pre-commit']) {
        const source = await script(`hook-${hook}`);
        await writeFile(join(hooks, hook), await readFile(source));
        await chmod(join(hooks, hook), 0o755);
      }
      if (viaHooksPath) gitIn(root, ['config', 'core.hooksPath', hooks.replaceAll('\\', '/')]);
      await everything();
      expect(await readdir(markers)).toEqual([]);
    });

    it('refuses Apply when the project config names a signing program', async () => {
      gitIn(root, ['config', 'gpg.program', await script('gpg')]);
      gitIn(root, ['config', 'commit.gpgSign', 'true']);
      const proposal = await turn(editHero);
      await expect(store().apply(project, proposal.id)).rejects.toThrow('gpg.program');
      expect(await readdir(markers)).toEqual([]);
    });
  });

  it('blanks the project filter drivers when it writes the index on git before 2.40 (A)', async () => {
    const markers = join(base, 'markers');
    await mkdir(markers);
    const marker = join(markers, 'clean').replaceAll('\\', '/');
    const filter = join(base, 'clean.sh');
    await writeFile(filter, `#!/bin/sh\necho ran > "${marker}"\ncat\n`);
    await chmod(filter, 0o755);
    await writeFile(join(root, '.gitattributes'), '* filter=mark.v1\n');
    // Make the footer's index entry racily clean, the case git rechecks through the filter
    // whenever it writes the index: the entry and the index file get the same time.
    const footer = join(root, 'app', 'src', 'footer.tsx');
    const then = new Date(Math.floor(Date.now() / 1000) * 1000 - 100_000);
    await utimes(footer, then, then);
    gitIn(root, ['update-index', '--refresh']);
    gitIn(root, ['config', 'filter.mark.v1.clean', `sh "${filter.replaceAll('\\', '/')}"`]);
    gitIn(root, ['config', 'filter.mark.v1.required', 'true']);
    const proposal = await turn(editHero);
    await utimes(join(root, '.git', 'index'), then, then);
    const oldGit = createProposalStore({
      git: createGitPlumbing(),
      now: () => new Date('2026-12-19T10:00:00Z'),
      // As on git before 2.40, which ignores GIT_ATTR_SOURCE: Frisket does not set it.
      gitVersion: () => Promise.resolve('git version 2.39.5 (Apple Git-154)'),
    });
    await oldGit.apply(project, proposal.id);
    expect(await readdir(markers)).toEqual([]);
    expect(gitIn(root, ['diff', '--cached', '--name-only', 'HEAD']).trim()).toBe('');
  });

  it('keeps edits made after a stop out of a recovered proposal (B)', async () => {
    const id = await store().beginTurn(project, 'Interrupted');
    await editHero();
    await store().touch(project, id);
    // Frisket stopped; time passes and the person edits a file the turn changed.
    await pause(2_100);
    await writeFile(hero(), 'my edit after the stop\n');
    const reopened = store();
    await reopened.recover(project, new Set());
    const [proposal] = await reopened.list(project);
    expect(proposal).toMatchObject({ id, status: 'pending', recovered: true });
    await expect(reopened.discard(project, id)).rejects.toMatchObject({
      code: 'proposal-conflict',
      message: expect.stringContaining('app/src/hero.tsx') as unknown,
    });
    await reopened.discard(project, id, { overwrite: true });
    expect(await readFile(hero(), 'utf8')).toBe('export const Hero = 1;\n');
  });

  it('counts an edit as later even when coarse file times round it down (C)', async () => {
    // The capture's clock runs 1.5 s ahead: a later edit's time can then fall before it.
    const id = await failedTurn(editHero, () => new Date(Date.now() + 1_500));
    await writeFile(hero(), 'my own edit after the turn\n');
    await expect(store().discard(project, id)).rejects.toMatchObject({
      code: 'proposal-conflict',
    });
  });

  it.each([
    ['a damaged record', () => '{ not json'],
    [
      'a record from another version',
      (text: string) => text.replace('"version": 3', '"version": 2'),
    ],
  ])('keeps a proposal with %s as failed until it is discarded (D)', async (_what, damage) => {
    const proposal = await turn(editHero);
    const record = join(root, '.frisket', 'proposals', proposal.id, 'proposal.json');
    await writeFile(record, damage(await readFile(record, 'utf8')));
    const [kept] = await store().list(project);
    expect(kept).toMatchObject({ id: proposal.id, status: 'failed' });
    await expect(store().beginTurn(project, 'Next')).rejects.toMatchObject({
      code: 'proposal-pending',
    });
    // No reliable time is left, so only an explicit overwrite discards it.
    await expect(store().discard(project, proposal.id)).rejects.toMatchObject({
      code: 'proposal-conflict',
    });
    await store().discard(project, proposal.id, { overwrite: true });
    expect(await readFile(hero(), 'utf8')).toBe('export const Hero = 1;\n');
    expect(await store().list(project)).toEqual([]);
  });

  it('drops a damaged record only when its snapshot is gone too (D)', async () => {
    const proposal = await turn(editHero);
    const folder = join(root, '.frisket', 'proposals', proposal.id);
    await writeFile(join(folder, 'proposal.json'), '{ not json');
    gitIn(root, ['update-ref', '-d', `refs/frisket/proposals/${proposal.id}/base`]);
    expect(await store().list(project)).toEqual([]);
    await expect(stat(folder)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps a crashed marker whose record does not match as failed (E)', async () => {
    const id = await store().beginTurn(project, 'Tampered');
    await editHero();
    const record = join(root, '.frisket', 'proposals', id, 'proposal.json');
    const meta = JSON.parse(await readFile(record, 'utf8')) as Record<string, unknown>;
    const other = execFileSync('git', ['mktree'], { cwd: root, input: '' }).toString('utf8').trim();
    await writeFile(record, JSON.stringify({ ...meta, baseTree: other }));
    await store().recover(project, new Set());
    const [kept] = await store().list(project);
    expect(kept).toMatchObject({ id, status: 'failed' });
    await store().discard(project, id, { overwrite: true });
    expect(await readFile(hero(), 'utf8')).toBe('export const Hero = 1;\n');
    await store().abandonTurn(project, await store().beginTurn(project, 'Next'));
  });

  describe('turns while a capture runs (B, F)', () => {
    /** Plumbing whose patch write waits until `release` is called. */
    function slowCapture() {
      const real = createGitPlumbing();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let reached: () => void = () => undefined;
      const blocked = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const plumbing: GitPlumbing = {
        run: (...call) => real.run(...call),
        toFile: async (...call) => {
          reached();
          await gate;
          return real.toFile(...call);
        },
      };
      return { plumbing, release, blocked };
    }

    const projectsOf = () => ({
      list: () =>
        Promise.resolve([
          {
            status: 'available' as const,
            id: project.id,
            name: 'Demo',
            rootPath: root,
            stage: 'references' as const,
            createdAt: '2026-12-19T10:00:00.000Z',
            updatedAt: '2026-12-19T10:00:00.000Z',
            lastOpenedAt: '2026-12-19T10:00:00.000Z',
          },
        ]),
    });
    /** A session whose turn edits the hero and ends at once. */
    const finishedSession = () =>
      ({
        send: (): TurnHandle => {
          writeFileSync(hero(), `export const Hero = ${String(Math.random())};\n`);
          return { turnId: 1, finished: Promise.resolve({} as never) };
        },
        onEvent: () => () => undefined,
      }) as unknown as ProviderSession;

    it('refuses a new turn at once while the last one is still being captured (F)', async () => {
      const { plumbing, release, blocked } = slowCapture();
      const turns = createTurnProposals({
        projects: projectsOf(),
        store: createProposalStore({ git: plumbing, now: () => new Date() }),
      });
      await turns.attachSession('s1', root);
      await turns.send('s1', finishedSession(), 'First');
      await blocked;
      const second = turns.send('s1', finishedSession(), 'Second');
      const outcome = await Promise.race([
        second.then(
          () => 'accepted',
          (error: unknown) => (error as { code?: string }).code ?? 'failed',
        ),
        pause(1_000).then(() => 'still waiting'),
      ]);
      release();
      await turns.drain(10_000);
      expect(outcome).toBe('proposal-pending');
    });

    it('waits for a running capture when asked to drain (B)', async () => {
      const { plumbing, release, blocked } = slowCapture();
      const captured: unknown[] = [];
      const turns = createTurnProposals({
        projects: projectsOf(),
        store: createProposalStore({ git: plumbing, now: () => new Date() }),
        onCaptured: (proposal) => captured.push(proposal),
      });
      await turns.attachSession('s1', root);
      await turns.send('s1', finishedSession(), 'Edits');
      await blocked;
      setTimeout(release, 200);
      await turns.drain(10_000);
      expect(captured).toHaveLength(1);
    });
  });

  it('captures a linked folder inside a newly ignored folder as a link, never entering it (G)', async () => {
    await mkdir(join(root, 'web'));
    await mkdir(join(outside, 'kept'));
    await writeFile(join(outside, 'kept', 'secret.txt'), 'outside\n');
    // A junction on Windows (no privilege needed), a folder link elsewhere.
    await symlink(
      join(outside, 'kept'),
      join(root, 'web', 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await writeFile(join(root, 'web', 'app.js'), 'app\n');
    const { plumbing, inputs } = wrapped();
    const proposal = await turn(async () => {
      await writeFile(join(root, '.gitignore'), 'node_modules/\nweb/\n');
      await writeFile(join(root, 'web', 'new.js'), 'new\n');
    }, store(plumbing));
    expect(proposal.files.map(({ path }) => path)).not.toContain('web/linked/secret.txt');
    expect(inputs.some(({ input }) => input.includes('web/linked/'))).toBe(false);
    await store().discard(project, proposal.id);
    expect(await readFile(join(outside, 'kept', 'secret.txt'), 'utf8')).toBe('outside\n');
  });

  it('stops proposal work at the request deadline (4)', async () => {
    await expect(withDeadline(() => store().beginTurn(project, 'Go'), 0)).rejects.toThrow(
      'did not finish in time',
    );
  });

  it.runIf(posix)('streams a big executable back with its mode (6)', async () => {
    const big = Buffer.alloc(17 * 1024 * 1024, 7);
    await writeFile(join(root, 'tool.bin'), big);
    await chmod(join(root, 'tool.bin'), 0o755);
    gitIn(root, ['add', 'tool.bin']);
    gitIn(root, ['commit', '--quiet', '-m', 'tool']);
    const proposal = await turn(() => rm(join(root, 'tool.bin')));
    await store().discard(project, proposal.id);
    const info = await stat(join(root, 'tool.bin'));
    expect(info.mode & 0o777).toBe(0o755);
    expect((await readFile(join(root, 'tool.bin'))).equals(big)).toBe(true);
  });

  it.runIf(posix)('refuses a linked local exclude file (7)', async () => {
    await rm(join(root, '.git', 'info', 'exclude'), { force: true });
    await mkdir(join(root, '.git', 'info'), { recursive: true });
    await symlink(join(outside, 'exclude'), join(root, '.git', 'info', 'exclude'));
    await expect(store().beginTurn(project, 'Go')).rejects.toMatchObject({
      code: 'unsafe-location',
    });
    expect(await readFile(join(outside, 'exclude'), 'utf8')).toBe('outside\n');
  });

  it('refuses a local exclude file hard linked to a file outside the project', async () => {
    await rm(join(root, '.git', 'info', 'exclude'), { force: true });
    await mkdir(join(root, '.git', 'info'), { recursive: true });
    await link(join(outside, 'exclude'), join(root, '.git', 'info', 'exclude'));
    await expect(store().beginTurn(project, 'Go')).rejects.toMatchObject({
      code: 'unsafe-location',
    });
    expect(await readFile(join(outside, 'exclude'), 'utf8')).toBe('outside\n');
  });

  it('blanks a project filter whose name holds a space', async () => {
    gitIn(root, ['config', 'filter.a b.clean', 'cat']);
    const proposal = await turn(editHero);
    const { plumbing, inputs } = wrapped();
    await store(plumbing).apply(project, proposal.id);
    // The last index write is the person's index, after the commit.
    const write = inputs.findLast(({ args }) => args.includes('update-index'));
    expect(write?.args).toContain('filter.a b.clean=');
    expect(write?.args).toContain('filter.a b.required=false');
  });

  it('reads config keys with spaces from NUL separated output', () => {
    const output = Buffer.from(
      'local\0filter.a b.clean\nx y\0global\0filter.lfs.required\ntrue\0local\0filter.c.process\0',
    );
    expect(scopedConfigKeys(output)).toEqual([
      { scope: 'local', key: 'filter.a b.clean' },
      { scope: 'global', key: 'filter.lfs.required' },
      { scope: 'local', key: 'filter.c.process' },
    ]);
  });

  it('refuses a proposal record changed outside Frisket (8)', async () => {
    const proposal = await turn(editHero);
    const record = join(root, '.frisket', 'proposals', proposal.id, 'proposal.json');
    const meta = JSON.parse(await readFile(record, 'utf8')) as Record<string, unknown>;
    // A real tree that is not the pre-turn one: the empty tree.
    const other = execFileSync('git', ['mktree'], { cwd: root, input: '' }).toString('utf8').trim();
    await writeFile(record, JSON.stringify({ ...meta, baseTree: other }));
    await expect(store().discard(project, proposal.id)).rejects.toMatchObject({
      code: 'proposal-conflict',
    });
    expect(await readFile(hero(), 'utf8')).toBe('export const Hero = 2;\n');
  });

  it('refuses to finish an Apply onto a commit Frisket did not make (8)', async () => {
    const proposal = await turn(editHero);
    const record = join(root, '.frisket', 'proposals', proposal.id, 'proposal.json');
    const meta = JSON.parse(await readFile(record, 'utf8')) as Record<string, unknown>;
    const head = gitIn(root, ['rev-parse', 'HEAD']).trim();
    await writeFile(
      record,
      JSON.stringify({ ...meta, applyingCommit: head, applyingParent: null }),
    );
    await expect(store().apply(project, proposal.id)).rejects.toMatchObject({
      code: 'proposal-conflict',
    });
    expect(gitIn(root, ['rev-parse', 'HEAD']).trim()).toBe(head);
  });

  it('never lists an already ignored folder inside a newly ignored one (9)', async () => {
    await mkdir(join(root, 'web', 'node_modules', 'pkg'), { recursive: true });
    await writeFile(join(root, 'web', 'app.js'), 'app\n');
    await writeFile(join(root, 'web', 'node_modules', 'pkg', 'index.js'), 'dependency\n');
    const { plumbing, inputs } = wrapped();
    const proposal = await turn(async () => {
      await writeFile(join(root, '.gitignore'), 'node_modules/\nweb/\n');
      await writeFile(join(root, 'web', 'new.js'), 'new\n');
    }, store(plumbing));
    expect(proposal.files).toEqual([
      { path: '.gitignore', change: 'modified' },
      { path: 'web/new.js', change: 'added' },
    ]);
    const checked = inputs.filter(({ args }) => args.includes('check-ignore'));
    expect(checked.some(({ input }) => input.includes('web/node_modules/pkg'))).toBe(false);
  });
});

describe('a file system without inodes (5)', () => {
  const projects = {
    list: () =>
      Promise.resolve([
        {
          status: 'available' as const,
          id: 'project-1',
          name: 'Demo',
          rootPath: '/projects/demo',
          stage: 'references' as const,
          createdAt: '2026-12-19T10:00:00.000Z',
          updatedAt: '2026-12-19T10:00:00.000Z',
          lastOpenedAt: '2026-12-19T10:00:00.000Z',
        },
      ]),
  };
  const turns = () =>
    createTurnProposals({
      projects,
      store: createProposalStore({ git: createGitPlumbing(), now: () => new Date() }),
      stat: () => Promise.resolve({ dev: 1n, ino: 0n }),
      realpath: (path) => Promise.resolve(path),
    });

  it('refuses a session inside a project', async () => {
    await expect(turns().attachSession('s1', '/projects/demo/app')).rejects.toMatchObject({
      code: 'unsafe-location',
    });
  });

  it('runs a session outside every project as before', async () => {
    const proposals = turns();
    await proposals.attachSession('s1', '/elsewhere/sketch');
    const handle: TurnHandle = { turnId: 1, finished: new Promise(() => undefined) };
    const session = {
      send: () => handle,
      onEvent: () => () => undefined,
    } as unknown as ProviderSession;
    expect(await proposals.send('s1', session, 'Hello')).toBe(handle);
  });
});
