import { resolve } from 'node:path';

import type { PermissionMode, SessionEvent } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { FakeProvider, type FakePermissionStep } from './testing/fake-provider.ts';

const ROOT = resolve('/work/site');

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

/** The calls of one turn: the edit, the in-project command, the far command, the fetch, the outside edit, the .git edit. */
const CALLS: readonly FakePermissionStep[] = [
  edit('src/a.tsx'),
  shell('ls src && cat src/a.tsx | wc -l'),
  shell('pnpm install'),
  fetchPage,
  outside,
  edit('.git/config'),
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
        'ls src && cat src/a.tsx | wc -l',
        'pnpm install',
        'WebFetch',
        'Edit .git/config',
      ],
      refused: ['Edit ../other/a.txt'],
    });
  });

  it('ask-before-shell runs file edits and asks before commands', async () => {
    expect(await run('ask-before-shell')).toEqual({
      asked: ['ls src && cat src/a.tsx | wc -l', 'pnpm install', 'WebFetch', 'Edit .git/config'],
      refused: ['Edit ../other/a.txt'],
    });
  });

  it('trust-project runs what stays inside the project and asks for the rest', async () => {
    expect(await run('trust-project')).toEqual({
      asked: ['pnpm install', 'WebFetch', 'Edit .git/config'],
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
});
