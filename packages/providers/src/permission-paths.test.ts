import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SessionEvent } from '@frisket/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  isProtectedPath,
  LINK_CHECK_MS,
  PermissionBroker,
  type PermissionRequest,
  type PermissionTurn,
  type RealPath,
  reachesProtectedFolder,
} from './permission-broker.ts';
import { FakeProvider, type FakeStep } from './testing/fake-provider.ts';

describe('isProtectedPath', () => {
  it.each([
    ['.git/config'],
    ['.GIT/hooks/pre-commit'],
    ['sub/.frisket/state.json'],
    ['C:\\p\\GIT~1\\hooks\\pre-commit'],
    ['C:\\p\\FRISKE~1\\x'],
    ['.git::$INDEX_ALLOCATION\\hooks\\pre-commit'],
    ['.git:stream'],
    ['.git.\\config'],
    ['.git \\config'],
    ['.git. . /config'],
    ['.Frisket../x'],
  ])('protects %s', (path) => {
    expect(isProtectedPath(path)).toBe(true);
  });

  it.each([['src/a.html'], ['C:\\p\\src\\a.html'], ['.github/workflows/ci.yml'], ['git/x']])(
    'leaves %s alone',
    (path) => {
      expect(isProtectedPath(path)).toBe(false);
    },
  );
});

describe('links into .git', () => {
  let project = '';

  beforeAll(async () => {
    project = await mkdtemp(join(tmpdir(), 'frisket-perm-'));
    await mkdir(join(project, '.git', 'hooks'), { recursive: true });
    await mkdir(join(project, 'src'));
    // A junction on Windows needs no privilege; a plain symlink elsewhere.
    const kind = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(join(project, '.git', 'hooks'), join(project, 'hooks-link'), kind);
    await symlink(join(project, '.git'), join(project, 'src', 'g'), kind);
  });

  afterAll(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it('finds a path that reaches .git through a link, even when the file does not exist yet', async () => {
    expect(await reachesProtectedFolder(project, ['hooks-link/pre-commit'])).toBe(true);
    expect(await reachesProtectedFolder(project, [join(project, 'src', 'g', 'config')])).toBe(true);
    expect(await reachesProtectedFolder(project, ['src/new/page.html'])).toBe(false);
  });

  it('keeps asking for a write through the link after a file approval', async () => {
    const write = (path: string): FakeStep => ({
      type: 'permission',
      toolName: 'Write',
      input: { file_path: path },
      paths: [path],
      preview: { kind: 'file-write', path, after: 'x', truncated: false },
      grantScope: 'project-files',
    });
    const fake = new FakeProvider({
      script: () => [write('src/a.html'), write('src/b.html'), write('hooks-link/pre-commit')],
      timeouts: { permissionMs: 2_000, interruptMs: 100, disposeMs: 100 },
    });
    const session = await fake.startSession({ cwd: project });
    const events: SessionEvent[] = [];
    session.onEvent((event) => {
      events.push(event);
      if (event.type === 'permission-request') {
        queueMicrotask(() => {
          session.replyPermission(event.requestId, 'allow-session');
        });
      }
    });
    await session.send({ text: 'go' }).finished;
    await session.close();
    const asked = events.flatMap((event) =>
      event.type === 'permission-request'
        ? [[event.preview?.kind === 'file-write' ? event.preview.path : '', event.canAllowSession]]
        : [],
    );
    expect(asked).toEqual([
      ['src/a.html', true],
      ['hooks-link/pre-commit', false],
    ]);
  });
});

/** A turn for driving the broker directly, recording what it emits. */
function fakeTurn(controller = new AbortController()) {
  const emitted: { requestId: string; canAllowSession?: boolean | undefined }[] = [];
  const resolved: string[] = [];
  const turn: PermissionTurn = {
    turnId: 1,
    signal: controller.signal,
    emit: (draft) => {
      emitted.push(draft);
    },
    resolved: (draft) => {
      resolved.push(draft.outcome);
    },
    fail: () => undefined,
  };
  return { turn, emitted, resolved, controller };
}

/** A realpath that waits until the test lets it go, then answers like the real one. */
function gatedRealPath() {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const realPath: RealPath = async (path) => {
    await gate;
    return realpath(path);
  };
  return {
    realPath,
    open: () => {
      open();
    },
  };
}

const bash = (command: string): PermissionRequest => ({
  toolName: 'Bash',
  input: { command },
  preview: { kind: 'command', command, truncated: false },
  grantScope: 'exact-command',
  grantKey: command,
});

describe('link check failures', () => {
  let project = '';

  beforeAll(async () => {
    project = await mkdtemp(join(tmpdir(), 'frisket-perm-fail-'));
    await mkdir(join(project, '.git'));
  });

  afterAll(async () => {
    await rm(project, { recursive: true, force: true });
  });

  it.runIf(process.platform !== 'win32')('asks when a path runs into a symlink loop', async () => {
    await symlink(join(project, 'loop-b'), join(project, 'loop-a'));
    await symlink(join(project, 'loop-a'), join(project, 'loop-b'));
    expect(await reachesProtectedFolder(project, ['loop-a/x.html'])).toBe(true);
  });

  it.each(['ELOOP', 'EACCES', 'EMFILE', 'EIO'])(
    'asks when realpath fails with %s instead of falling back to the text check',
    async (code) => {
      const failing: RealPath = (path) =>
        path.endsWith('x.html')
          ? Promise.reject(Object.assign(new Error(code), { code }))
          : realpath(path);
      expect(await reachesProtectedFolder(project, ['src/x.html'], failing)).toBe(true);
      // The same for the protected folder's own real path.
      const rootFails: RealPath = (path) =>
        path.endsWith('.git')
          ? Promise.reject(Object.assign(new Error(code), { code }))
          : realpath(path);
      expect(await reachesProtectedFolder(project, ['src/x.html'], rootFails)).toBe(true);
    },
  );

  it('climbs past a missing part as before', async () => {
    expect(await reachesProtectedFolder(project, ['src/new/deep/x.html'])).toBe(false);
  });

  it('asks when the check does not answer in time, as with a hung mount', async () => {
    const hung: RealPath = () => new Promise(() => undefined);
    expect(await reachesProtectedFolder(project, ['src/x.html'], hung, 20)).toBe(true);
  });

  it('starts the request with no chat approval once the 2 s cap passes', async () => {
    vi.useFakeTimers();
    try {
      const broker = new PermissionBroker(project, 60_000, () => new Promise(() => undefined));
      const { turn, emitted } = fakeTurn();
      void broker.request(turn, {
        toolName: 'Write',
        input: {},
        paths: ['src/x.html'],
        grantScope: 'project-files',
      });
      await vi.advanceTimersByTimeAsync(LINK_CHECK_MS - 1);
      expect(emitted).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(emitted).toMatchObject([{ canAllowSession: false }]);
      broker.clear('done');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a project under a folder that looks like a short name', () => {
  let project = '';

  beforeAll(async () => {
    const base = await mkdtemp(join(tmpdir(), 'frisket-perm-short-'));
    project = join(base, 'old~2', 'site');
    await mkdir(join(project, 'src'), { recursive: true });
  });

  afterAll(async () => {
    await rm(join(project, '..', '..'), { recursive: true, force: true });
  });

  it('judges only the part below the project root', async () => {
    expect(isProtectedPath(join(project, 'src', 'a.html'), project)).toBe(false);
    expect(isProtectedPath(join(project, 'GIT~1', 'config'), project)).toBe(true);
    const broker = new PermissionBroker(project, 60_000);
    const { turn, emitted } = fakeTurn();
    const answer = broker.request(turn, {
      toolName: 'Write',
      input: {},
      paths: [join(project, 'src', 'a.html')],
      grantScope: 'project-files',
    });
    // The link check reads the disk: wait for the request rather than a fixed tick.
    await vi.waitFor(() => {
      expect(emitted).toMatchObject([{ canAllowSession: true }]);
    });
    broker.reply(emitted[0]?.requestId ?? '', 'allow-session');
    expect(await answer).toEqual({ allow: true });
    // The approval covers the next file in the project.
    expect(
      await broker.request(turn, {
        toolName: 'Write',
        input: {},
        paths: ['src/b.html'],
        grantScope: 'project-files',
      }),
    ).toEqual({ allow: true });
  });
});

describe('requests that race the link check', () => {
  const project = join(tmpdir(), 'frisket-perm-race-missing');

  it('keeps two concurrent requests with the same key apart', async () => {
    const { realPath, open } = gatedRealPath();
    const broker = new PermissionBroker(project, 60_000, realPath);
    const { turn, emitted } = fakeTurn();
    const first = broker.request(turn, bash('pnpm build'));
    const second = broker.request(turn, bash('pnpm build'));
    open();
    await vi.waitFor(() => {
      expect(emitted.map((draft) => draft.requestId)).toEqual(['perm-1', 'perm-2']);
    });
    broker.reply('perm-1', 'allow-session');
    expect(await first).toEqual({ allow: true });
    // The second was already asking: the grant from the first does not answer it.
    broker.reply('perm-2', 'deny');
    expect(await second).toMatchObject({ allow: false });
    // A later identical command rides on the grant; a different one still asks.
    expect(await broker.request(turn, bash('pnpm build'))).toEqual({ allow: true });
    void broker.request(turn, bash('pnpm build '));
    await vi.waitFor(() => {
      expect(emitted).toHaveLength(3);
    });
    broker.clear('done');
  });

  it('denies without asking when the session closes during the check', async () => {
    const { realPath, open } = gatedRealPath();
    const broker = new PermissionBroker(project, 60_000, realPath);
    const { turn, emitted, resolved } = fakeTurn();
    const answer = broker.request(turn, bash('ls'));
    broker.clear('the session closed');
    open();
    expect(await answer).toEqual({ allow: false, reason: 'the session closed' });
    expect(emitted).toHaveLength(0);
    expect(resolved).toHaveLength(0);
  });

  it('denies without asking when the turn ends during the check', async () => {
    const { realPath, open } = gatedRealPath();
    const broker = new PermissionBroker(project, 60_000, realPath);
    const { turn, emitted } = fakeTurn();
    const answer = broker.request(turn, bash('ls'));
    broker.denyTurn(1, 'the turn ended');
    open();
    expect(await answer).toEqual({ allow: false, reason: 'the turn ended' });
    expect(emitted).toHaveLength(0);
  });

  it('denies without asking when the request is aborted during the check', async () => {
    const { realPath, open } = gatedRealPath();
    const broker = new PermissionBroker(project, 60_000, realPath);
    const { turn, emitted } = fakeTurn();
    const abort = new AbortController();
    const answer = broker.request(turn, { ...bash('ls'), signal: abort.signal });
    abort.abort();
    open();
    expect(await answer).toMatchObject({ allow: false });
    expect(emitted).toHaveLength(0);
  });
});
