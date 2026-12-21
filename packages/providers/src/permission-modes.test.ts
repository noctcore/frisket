import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PermissionMode, SessionEvent } from '@frisket/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PermissionBroker, type PermissionTurn, type RealPath } from './permission-broker.ts';
import { FakeProvider, type FakePermissionStep } from './testing/fake-provider.ts';

let BASE = '';
let ROOT = '';
const onWindows = process.platform === 'win32';

beforeAll(async () => {
  BASE = await realpath(await mkdtemp(join(tmpdir(), 'frisket-modes-')));
  ROOT = join(BASE, 'site');
  await mkdir(join(ROOT, 'src'), { recursive: true });
  await mkdir(join(BASE, 'outside'), { recursive: true });
  await writeFile(join(ROOT, 'src', 'a.tsx'), 'a');
  await writeFile(join(ROOT, 'package.json'), '{}');
  await writeFile(join(BASE, 'outside', 'secret'), 's');
  // A folder link out of the project; a junction needs no extra rights on Windows.
  await symlink(join(BASE, 'outside'), join(ROOT, 'src', 'out'), 'junction');
  // File links need extra rights on Windows: the test using them is skipped there.
  if (onWindows) return;
  await symlink(join(BASE, 'outside', 'missing'), join(ROOT, 'src', 'dangling'));
  await symlink(join(ROOT, 'package.json'), join(ROOT, 'src', 'pkg.json'));
});

afterAll(async () => {
  await rm(BASE, { recursive: true, force: true });
});

const edit = (path: string): FakePermissionStep => ({
  type: 'permission',
  toolName: 'Edit',
  input: { file_path: path },
  paths: [path],
  preview: { kind: 'file-write', path, before: 'a', after: 'b', truncated: false },
  grantScope: 'project-files',
  action: 'edit-file',
});

const shell = (command: string): FakePermissionStep => ({
  type: 'permission',
  toolName: 'Bash',
  input: { command },
  preview: { kind: 'command', command, truncated: false },
  grantScope: 'exact-command',
  grantKey: command,
  action: 'run-command',
});

const fetchPage: FakePermissionStep = {
  type: 'permission',
  toolName: 'WebFetch',
  input: { url: 'https://example.com' },
  action: 'other',
};

const outside: FakePermissionStep = { ...edit('../other/a.txt') };

const tool = (
  toolName: string,
  path: string,
  action: 'read-file' | 'other',
): FakePermissionStep => ({
  type: 'permission',
  toolName,
  input: { path },
  paths: [path],
  action,
});

/** One call of each kind the modes tell apart. */
const CALLS: readonly FakePermissionStep[] = [
  edit('src/a.tsx'),
  shell('cat src/a.tsx'),
  shell('pnpm install'),
  fetchPage,
  outside,
  edit('.git/config'),
  tool('Read', 'src/a.tsx', 'read-file'),
  tool('mcp__files__open', 'src/a.tsx', 'other'),
  edit('package.json'),
  edit('vite.config.ts'),
  edit('app/frisket/runtime.ts'),
  edit('Web/TSCONFIG.app.json'),
  shell('touch package.json'),
  shell('cat src/out/secret'),
];

/** The calls that touch a file the tooling runs: they ask in every mode but dont-ask. */
const TOOLING = [
  'Edit package.json',
  'Edit vite.config.ts',
  'Edit app/frisket/runtime.ts',
  'Edit Web/TSCONFIG.app.json',
  'touch package.json',
];

/**
 * Runs the calls in `mode`, answering every question with `allow-once`, and returns which tool
 * calls asked and which were refused without asking (by the reason the turn failed with).
 */
async function run(
  mode: PermissionMode,
  steps: readonly FakePermissionStep[] = CALLS,
): Promise<{ asked: string[]; refused: string[] }> {
  const asked: string[] = [];
  const refused: string[] = [];
  for (const step of steps) {
    const fake = new FakeProvider({
      script: () => [step],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT, permissionMode: mode });
    const label =
      step.preview?.kind === 'command'
        ? step.preview.command
        : `${step.toolName} ${step.paths?.[0] ?? ''}`.trim();
    session.onEvent((event: SessionEvent) => {
      if (event.type !== 'permission-request') return;
      asked.push(label);
      queueMicrotask(() => {
        session.replyPermission(event.requestId, 'allow-once');
      });
    });
    const end = await session.send({ text: 'go' }).finished;
    if (end.type === 'error') refused.push(label);
    await session.close();
  }
  return { asked, refused };
}

describe('the permission modes', () => {
  it('always-ask asks before every edit and command', async () => {
    expect(await run('always-ask')).toEqual({
      asked: [
        'Edit src/a.tsx',
        'cat src/a.tsx',
        'pnpm install',
        'WebFetch',
        'Edit .git/config',
        'Read src/a.tsx',
        'mcp__files__open src/a.tsx',
        ...TOOLING,
        'cat src/out/secret',
      ],
      refused: ['Edit ../other/a.txt'],
    });
  });

  it('ask-before-shell runs file edits and asks before commands', async () => {
    expect(await run('ask-before-shell')).toEqual({
      asked: [
        'cat src/a.tsx',
        'pnpm install',
        'WebFetch',
        'Edit .git/config',
        'Read src/a.tsx',
        'mcp__files__open src/a.tsx',
        ...TOOLING,
        'cat src/out/secret',
      ],
      refused: ['Edit ../other/a.txt'],
    });
  });

  it('trust-project runs what stays inside the project and asks for the rest', async () => {
    expect(await run('trust-project')).toEqual({
      asked: [
        'pnpm install',
        'WebFetch',
        'Edit .git/config',
        'mcp__files__open src/a.tsx',
        ...TOOLING,
        'cat src/out/secret',
      ],
      refused: ['Edit ../other/a.txt'],
    });
  });

  it('dont-ask runs everything but a write into .git', async () => {
    expect(await run('dont-ask')).toEqual({ asked: ['Edit .git/config'], refused: [] });
  });

  it('turns allow-session into allow-once while the session always asks', async () => {
    const fake = new FakeProvider({
      script: () => [shell('pnpm build'), shell('pnpm build')],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT, permissionMode: 'always-ask' });
    const outcomes: string[] = [];
    session.onEvent((event) => {
      if (event.type === 'permission-resolved') outcomes.push(event.outcome);
      if (event.type === 'permission-request') {
        queueMicrotask(() => {
          session.replyPermission(event.requestId, 'allow-session');
        });
      }
    });
    await session.send({ text: 'go' }).finished;
    await session.close();
    expect(outcomes).toEqual(['allow-once', 'allow-once']);
  });

  it('forgets session approvals on a switch to always-ask and refuses a closed session', async () => {
    const fake = new FakeProvider({
      script: () => [shell('pnpm build')],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT });
    let asked = 0;
    session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      asked += 1;
      queueMicrotask(() => {
        session.replyPermission(event.requestId, 'allow-session');
      });
    });
    await session.send({ text: 'one' }).finished;
    await session.send({ text: 'two' }).finished;
    expect(asked).toBe(1);
    session.setPermissionMode('always-ask');
    session.setPermissionMode('ask-before-shell');
    await session.send({ text: 'three' }).finished;
    expect(asked).toBe(2);
    await session.close();
    expect(() => {
      session.setPermissionMode('dont-ask');
    }).toThrow(/closed/);
  });

  it.skipIf(onWindows)(
    'asks when a link turns a plain path into an outside or tooling one',
    async () => {
      expect(
        await run('trust-project', [shell('touch src/dangling'), shell('rm src/pkg.json')]),
      ).toEqual({ asked: ['touch src/dangling', 'rm src/pkg.json'], refused: [] });
      expect(await run('ask-before-shell', [edit('src/pkg.json')])).toEqual({
        asked: ['Edit src/pkg.json'],
        refused: [],
      });
    },
  );
});

/** A turn that records what the broker asks. */
function fakeTurn(): { turn: PermissionTurn; asked: string[] } {
  const asked: string[] = [];
  const turn: PermissionTurn = {
    turnId: 1,
    signal: new AbortController().signal,
    emit: (draft) => {
      asked.push(draft.requestId);
    },
    resolved: () => undefined,
    fail: () => undefined,
  };
  return { turn, asked };
}

/** A realpath held until the test lets it go. */
function heldRealPath(): { realPath: RealPath; release: () => void } {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  return {
    realPath: async (path) => {
      await gate;
      return realpath(path);
    },
    release,
  };
}

describe('tooling files', () => {
  it('ask every time: a session approval does not cover them', async () => {
    const fake = new FakeProvider({
      script: () => [edit('package.json'), edit('package.json')],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: ROOT, permissionMode: 'trust-project' });
    let asked = 0;
    session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      asked += 1;
      queueMicrotask(() => {
        session.replyPermission(event.requestId, 'allow-session');
      });
    });
    await session.send({ text: 'go' }).finished;
    await session.close();
    expect(asked).toBe(2);
  });
});

describe('a mode switch during the link check', () => {
  it('refuses an outside edit started in dont-ask once the chat leaves dont-ask', async () => {
    const { realPath, release } = heldRealPath();
    const broker = new PermissionBroker(ROOT, 60_000, realPath, 'dont-ask');
    const { turn } = fakeTurn();
    const answer = broker.request(turn, {
      toolName: 'Edit',
      input: {},
      paths: [join(BASE, 'outside', 'secret')],
      action: 'edit-file',
    });
    broker.setMode('trust-project');
    release();
    expect(await answer).toMatchObject({ allow: false });
  });

  it('asks for an edit started in trust-project once the chat always asks', async () => {
    const { realPath, release } = heldRealPath();
    const broker = new PermissionBroker(ROOT, 60_000, realPath, 'trust-project');
    const { turn, asked } = fakeTurn();
    void broker.request(turn, {
      toolName: 'Edit',
      input: {},
      paths: ['src/a.tsx'],
      action: 'edit-file',
    });
    broker.setMode('always-ask');
    release();
    await new Promise((done) => setTimeout(done, 20));
    expect(asked).toHaveLength(1);
    broker.clear('done');
  });
});
