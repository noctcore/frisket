import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SessionEvent } from '@frisket/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isProtectedPath, reachesProtectedFolder } from './permission-broker.ts';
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
