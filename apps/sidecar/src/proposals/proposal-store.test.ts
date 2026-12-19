import type { Proposal, ProposalsChangedEvent } from '@frisket/contracts';
import type { ProviderSession, TurnHandle } from '@frisket/providers';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectOperationError } from '../projects/errors.ts';
import { createGitPlumbing } from '../projects/git.ts';
import { commitMessageOf, createProposalStore, type ProposalProject } from './proposal-store.ts';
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

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const gitIn = (dir: string, args: string[]): string =>
  execFileSync('git', args, { cwd: dir, env: { ...process.env, ...IDENTITY } }).toString('utf8');

/** The bytes of every file under `dir`, `.git` left out, keyed by `/` separated path. */
async function treeOf(dir: string, prefix = ''): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (path === '.git') continue;
    if (entry.isDirectory()) {
      for (const [inner, bytes] of await treeOf(dir, path)) files.set(inner, bytes);
    } else {
      files.set(path, await readFile(join(dir, ...path.split('/'))));
    }
  }
  return files;
}

const withoutData = (tree: Map<string, Buffer>): Map<string, Buffer> =>
  new Map([...tree].filter(([path]) => !path.startsWith('.frisket/')));

const BINARY = Buffer.from([0, 1, 2, 255, 254, 0, 13, 10, 13]);

describe.runIf(hasGit)('proposals on a real git repository', () => {
  let root: string;
  let project: ProposalProject;
  const store = () =>
    createProposalStore({ git: createGitPlumbing(), now: () => new Date('2026-12-19T10:00:00Z') });

  beforeEach(async () => {
    // Spaces, a shell metacharacter and non ASCII letters in the folder name.
    root = await mkdtemp(join(tmpdir(), 'frisket proposals $(x) żółw '));
    gitIn(root, ['init', '--quiet']);
    await mkdir(join(root, 'app', 'src'), { recursive: true });
    await writeFile(join(root, 'app', 'src', 'hero.tsx'), 'export const Hero = 1;\r\n');
    await writeFile(join(root, 'app', 'src', 'footer.tsx'), 'export const Footer = 1;\n');
    await writeFile(join(root, 'app', 'logo.bin'), BINARY);
    await writeFile(join(root, '.gitignore'), 'node_modules/\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '--quiet', '-m', 'initial']);
    // Uncommitted work from before the turn: a dirty tracked file and an untracked one.
    await writeFile(join(root, 'app', 'src', 'footer.tsx'), 'export const Footer = 2;\n');
    await writeFile(join(root, 'notes.md'), 'my own notes\n');
    project = { id: 'project-1', root };
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** What a turn does: edit two files, add one, delete the binary one. */
  async function agentEdits(): Promise<void> {
    await writeFile(join(root, 'app', 'src', 'hero.tsx'), 'export const Hero = 2;\r\n');
    await writeFile(join(root, 'notes.md'), 'my own notes\nand the agent line\n');
    await mkdir(join(root, 'app', 'src', 'sections'));
    await writeFile(join(root, 'app', 'src', 'sections', 'pricing.tsx'), 'export {};\n');
    await rm(join(root, 'app', 'logo.bin'));
    // Frisket's own data changes during a turn too; it is never part of a proposal.
    await mkdir(join(root, '.frisket', 'tokens'), { recursive: true });
    await writeFile(join(root, '.frisket', 'tokens', 'tokens.json'), '{}\n');
  }

  async function runTurn(prompt = 'Make the hero bolder'): Promise<Proposal> {
    const proposals = store();
    const id = await proposals.beginTurn(project, prompt);
    await agentEdits();
    const proposal = await proposals.finishTurn(project, id);
    if (proposal === null) throw new Error('expected a proposal');
    return proposal;
  }

  it('captures the turn as a proposal and discard restores the pre-turn tree byte for byte', async () => {
    const before = await treeOf(root);
    const proposal = await runTurn();
    expect(proposal.files).toEqual([
      { path: 'app/logo.bin', change: 'deleted' },
      { path: 'app/src/hero.tsx', change: 'modified' },
      { path: 'app/src/sections/pricing.tsx', change: 'added' },
      { path: 'notes.md', change: 'modified' },
    ]);
    expect(proposal.patch).toContain('-export const Hero = 1;\r\n+export const Hero = 2;\r\n');
    expect(proposal.patch).toContain('+and the agent line');
    expect(proposal.patch).toContain('GIT binary patch');
    expect(proposal.patch).not.toContain('.frisket');
    expect(proposal.view).toBe('proposed');
    // The waiting proposal stays out of the person's own git status.
    const status = gitIn(root, ['status', '--porcelain', '--untracked-files=all']);
    expect(status).toContain('?? app/src/sections/pricing.tsx');
    expect(status).not.toContain('.frisket/proposals');

    await store().discard(project, proposal.id);
    expect(withoutData(await treeOf(root))).toEqual(withoutData(before));
    expect(gitIn(root, ['for-each-ref', 'refs/frisket'])).toBe('');
  });

  it('applies the turn as one commit with a readable message and leaves other work uncommitted', async () => {
    const commitsBefore = Number(gitIn(root, ['rev-list', '--count', 'HEAD']).trim());
    const proposal = await runTurn('Make the hero bolder\n\nAnd add a pricing section.');
    const working = await treeOf(root);
    const { commit } = await store().apply(project, proposal.id);

    expect(Number(gitIn(root, ['rev-list', '--count', 'HEAD']).trim())).toBe(commitsBefore + 1);
    expect(gitIn(root, ['rev-parse', 'HEAD']).trim()).toBe(commit);
    expect(gitIn(root, ['log', '-1', '--format=%s']).trim()).toBe(
      'Apply proposal: Make the hero bolder',
    );
    expect(gitIn(root, ['show', '--name-status', '--format=', commit]).trim().split('\n')).toEqual([
      'D\tapp/logo.bin',
      'M\tapp/src/hero.tsx',
      'A\tapp/src/sections/pricing.tsx',
      'A\tnotes.md',
    ]);
    // The working tree is untouched, the commit carries the agent's bytes, and the dirty footer
    // from before the turn is still only in the working tree.
    expect(withoutData(await treeOf(root))).toEqual(withoutData(working));
    expect(gitIn(root, ['show', `${commit}:app/src/hero.tsx`])).toBe('export const Hero = 2;\r\n');
    expect(gitIn(root, ['status', '--porcelain']).trim().split('\n')).toEqual([
      'M app/src/footer.tsx',
      '?? .frisket/',
    ]);
    expect(await store().list(project)).toEqual([]);
  });

  it('refuses a new turn while a proposal waits', async () => {
    await runTurn();
    await expect(store().beginTurn(project, 'Another change')).rejects.toMatchObject({
      code: 'proposal-pending',
    });
  });

  it('compares the proposed and pre-turn trees, safely repeated', async () => {
    const before = await treeOf(root);
    const proposal = await runTurn();
    const proposed = withoutData(await treeOf(root));
    const proposals = store();

    expect((await proposals.compare(project, proposal.id, 'pre-turn')).view).toBe('pre-turn');
    expect(withoutData(await treeOf(root))).toEqual(withoutData(before));
    await proposals.compare(project, proposal.id, 'pre-turn');
    expect(withoutData(await treeOf(root))).toEqual(withoutData(before));

    await proposals.compare(project, proposal.id, 'proposed');
    await proposals.compare(project, proposal.id, 'proposed');
    expect(withoutData(await treeOf(root))).toEqual(proposed);

    // Apply from the pre-turn view puts the proposed tree back first.
    await proposals.compare(project, proposal.id, 'pre-turn');
    await proposals.apply(project, proposal.id);
    expect(withoutData(await treeOf(root))).toEqual(proposed);
  });

  it('leaves no proposal for a turn that changed nothing', async () => {
    const proposals = store();
    const id = await proposals.beginTurn(project, 'Just look around');
    expect(await proposals.finishTurn(project, id)).toBeNull();
    expect(await proposals.list(project)).toEqual([]);
    expect(await readdir(join(root, '.frisket', 'proposals'))).toEqual([]);
  });

  it('keeps a turn that crashed mid way as a pending proposal on the next open', async () => {
    const before = await treeOf(root);
    const id = await store().beginTurn(project, 'Crashing turn');
    await agentEdits();
    // The agent's last activity was noted before the crash, a moment after its edits.
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    await store().touch(project, id);
    // A new process: nothing is live, the marker is still on disk.
    const reopened = store();
    await reopened.recover(project, new Set());
    const [proposal] = await reopened.list(project);
    expect(proposal?.id).toBe(id);
    expect(proposal?.files).toHaveLength(4);
    await reopened.discard(project, id);
    expect(withoutData(await treeOf(root))).toEqual(withoutData(before));
  });

  it('does not recover a turn that is still running in this process', async () => {
    const proposals = store();
    const id = await proposals.beginTurn(project, 'Still running');
    await proposals.recover(project, new Set([id]));
    expect(await proposals.list(project)).toEqual([]);
    await expect(proposals.beginTurn(project, 'Second')).rejects.toBeInstanceOf(
      ProjectOperationError,
    );
  });

  it('applies on a repository with no commits yet', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'frisket proposals empty '));
    try {
      gitIn(empty, ['init', '--quiet']);
      const fresh = { id: 'project-2', root: empty };
      const proposals = store();
      const id = await proposals.beginTurn(fresh, 'First page');
      await writeFile(join(empty, 'index.html'), '<h1>Hi</h1>\n');
      const proposal = await proposals.finishTurn(fresh, id);
      if (proposal === null) throw new Error('expected a proposal');
      const { commit } = await proposals.apply(fresh, proposal.id);
      expect(gitIn(empty, ['rev-list', '--count', commit]).trim()).toBe('1');
      expect(gitIn(empty, ['status', '--porcelain']).trim()).toBe('');
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it('runs a session turn in a project folder as a proposal', async () => {
    let finish: () => void = () => undefined;
    const session = {
      send: (): TurnHandle => ({
        turnId: 1,
        finished: new Promise((resolve) => {
          finish = () => {
            resolve({} as never);
          };
        }),
      }),
      onEvent: () => () => undefined,
    } as unknown as ProviderSession;
    const captured: (Proposal | null)[] = [];
    let done: () => void = () => undefined;
    const settled = new Promise<void>((resolve) => {
      done = resolve;
    });
    const turns = createTurnProposals({
      projects: {
        list: () =>
          Promise.resolve([
            {
              status: 'available',
              id: project.id,
              name: 'Demo',
              rootPath: root,
              stage: 'design',
              createdAt: '2026-12-19T10:00:00.000Z',
              updatedAt: '2026-12-19T10:00:00.000Z',
              lastOpenedAt: '2026-12-19T10:00:00.000Z',
            },
          ]),
      },
      store: store(),
      onCaptured: (proposal) => {
        captured.push(proposal);
        done();
      },
    });
    // The session's folder is spelled differently from the project's root.
    await turns.attachSession('s1', join(root, 'app', '..'));
    const handle = await turns.send('s1', session, 'Make the hero bolder');
    expect(handle.turnId).toBe(1);
    await expect(turns.send('s1', session, 'Too soon')).rejects.toMatchObject({
      code: 'proposal-pending',
    });
    await agentEdits();
    finish();
    await settled;
    expect(captured[0]?.files).toHaveLength(4);
    expect((await turns.list(project.id)).map(({ id }) => id)).toEqual([captured[0]?.id]);
    await expect(turns.list('other')).rejects.toMatchObject({ code: 'unknown-project' });
  });
});

describe.runIf(hasGit)('apply directly', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'frisket apply directly '));
    gitIn(root, ['init', '--quiet']);
    await writeFile(join(root, 'hero.tsx'), 'export const Hero = 1;\n');
    gitIn(root, ['add', '-A']);
    gitIn(root, ['commit', '--quiet', '-m', 'initial']);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** One turn that runs `edit` in the folder; the event pushed after it, and what still waits. */
  async function turnWith(
    edit: () => Promise<void>,
  ): Promise<{ event: ProposalsChangedEvent; waiting: number }> {
    let finish: () => void = () => undefined;
    const session = {
      send: (): TurnHandle => ({
        turnId: 1,
        finished: new Promise((resolve) => {
          finish = () => {
            resolve({} as never);
          };
        }),
      }),
      onEvent: () => () => undefined,
    } as unknown as ProviderSession;
    let pushed: (event: ProposalsChangedEvent) => void = () => undefined;
    const event = new Promise<ProposalsChangedEvent>((resolve) => {
      pushed = resolve;
    });
    const turns = createTurnProposals({
      projects: {
        list: () =>
          Promise.resolve([
            {
              status: 'available',
              id: 'project-1',
              name: 'Demo',
              rootPath: root,
              stage: 'design',
              createdAt: '2026-12-19T10:00:00.000Z',
              updatedAt: '2026-12-19T10:00:00.000Z',
              lastOpenedAt: '2026-12-19T10:00:00.000Z',
            },
          ]),
      },
      store: createProposalStore({
        git: createGitPlumbing(),
        now: () => new Date('2026-12-19T10:00:00Z'),
      }),
      applyDirectly: () => true,
      emit: pushed,
    });
    await turns.attachSession('s1', root);
    await turns.send('s1', session, 'Make the hero bolder');
    await edit();
    finish();
    const result = await event;
    expect(result).toMatchObject({ projectId: 'project-1', prompt: 'Make the hero bolder' });
    return { event: result, waiting: (await turns.list('project-1')).length };
  }

  it('commits the turn as soon as it is captured and leaves nothing waiting', async () => {
    const { event, waiting } = await turnWith(() =>
      writeFile(join(root, 'hero.tsx'), 'export const Hero = 2;\n'),
    );
    expect(event.applyError).toBeUndefined();
    expect(gitIn(root, ['rev-parse', 'HEAD']).trim()).toBe(event.appliedCommit);
    expect(waiting).toBe(0);
  });

  it('keeps the proposal waiting and says why when the apply is refused', async () => {
    const { event, waiting } = await turnWith(async () => {
      await writeFile(join(root, 'hero.tsx'), 'export const Hero = 2;\n');
      // A staged change on a path the turn changed: Apply refuses rather than commit it.
      gitIn(root, ['add', 'hero.tsx']);
    });
    expect(event.appliedCommit).toBeUndefined();
    expect(event.applyError).toMatch(/hero\.tsx/);
    expect(waiting).toBe(1);
  });
});

describe('the apply commit message', () => {
  it('uses the first prompt line as a short subject and lists the files', () => {
    const message = commitMessageOf(`  ${'Rework the whole landing page '.repeat(4)}\nmore`, [
      { path: 'app/a.tsx', change: 'modified' },
    ]);
    const [subject] = message.split('\n');
    expect(subject?.startsWith('Apply proposal: Rework the whole landing page')).toBe(true);
    expect(subject?.endsWith('...')).toBe(true);
    expect(message).toContain('  modified: app/a.tsx');
  });
});
