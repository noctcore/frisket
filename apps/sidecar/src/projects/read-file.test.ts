import { execFileSync } from 'node:child_process';
import { link, mkdir, mkdtemp, open, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pathRulesFor } from './path-safety.ts';
import { readProjectFile } from './read-file.ts';

let base: string;
let root: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'frisket-read-file-'));
  root = join(base, 'project');
  await mkdir(join(root, 'app', 'src'), { recursive: true });
  await writeFile(join(root, 'app', 'src', 'App.tsx'), 'export function App() {}\n');
  await writeFile(join(base, 'outside.txt'), 'not yours');
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'read',
    (error: unknown) => (error as { code?: string }).code ?? 'unknown',
  );

describe('readProjectFile', () => {
  it('reads a text file inside the project', async () => {
    expect(await readProjectFile(root, 'app/src/App.tsx')).toBe('export function App() {}\n');
  });

  it('refuses a path that leaves the project before touching the disk', async () => {
    expect(await codeOf(readProjectFile(root, '../outside.txt'))).toBe('invalid-input');
    expect(await codeOf(readProjectFile(root, join(base, 'outside.txt')))).toBe('invalid-input');
  });

  it('refuses a Windows short name, which can name a hidden folder without a dot', async () => {
    const win = { rules: pathRulesFor('win32') };
    const codes = await Promise.all(
      ['GIT~1/config', 'ENV~1', 'FRISKE~1/state.json'].map((path) =>
        codeOf(readProjectFile(root, path, win)),
      ),
    );
    expect(codes).toEqual(Array(3).fill('invalid-input'));
  });

  it('refuses a plain path whose real path is a hidden file inside the project', async () => {
    await mkdir(join(root, '.git'));
    await writeFile(join(root, '.git', 'config'), '[core]\n');
    await writeFile(join(root, 'app', 'plain.txt'), 'plain');
    const rootReal = await realpath(root);
    const plain = join(rootReal, 'app', 'plain.txt');
    const hidden = join(rootReal, '.git', 'config');
    const mapped = (path: string): Promise<string> =>
      path === plain ? Promise.resolve(hidden) : realpath(path);
    expect(await codeOf(readProjectFile(root, 'app/plain.txt', { realpath: mapped }))).toBe(
      'file-unavailable',
    );
  });

  it('refuses a file whose real path changes after the open', async () => {
    await writeFile(join(root, 'app', 'plain.txt'), 'plain');
    const rootReal = await realpath(root);
    const plain = join(rootReal, 'app', 'plain.txt');
    let calls = 0;
    const swapped = (path: string): Promise<string> => {
      if (path !== plain) return realpath(path);
      calls += 1;
      return Promise.resolve(calls === 1 ? plain : join(base, 'outside.txt'));
    };
    expect(await codeOf(readProjectFile(root, 'app/plain.txt', { realpath: swapped }))).toBe(
      'file-unavailable',
    );
  });

  // A junction needs no elevation on Windows, so this escape runs on every OS.
  it('refuses a folder link that points outside the project', async () => {
    await symlink(base, join(root, 'app', 'up'), 'junction');
    expect(await codeOf(readProjectFile(root, 'app/up/outside.txt'))).toBe('file-unavailable');
  });

  it('refuses a missing file, a folder, a binary file and a file over the cap', async () => {
    await writeFile(join(root, 'app', 'logo.bin'), Buffer.from([0x89, 0x50, 0, 1]));
    await writeFile(join(root, 'app', 'big.txt'), 'x'.repeat(65));
    const codes = await Promise.all([
      codeOf(readProjectFile(root, 'app/missing.ts')),
      codeOf(readProjectFile(root, 'app/src')),
      codeOf(readProjectFile(root, 'app/logo.bin')),
      codeOf(readProjectFile(root, 'app/big.txt', { maxBytes: 64 })),
    ]);
    expect(codes).toEqual(Array(4).fill('file-unavailable'));
  });

  it('refuses a handle that reports no link count, failing closed', async () => {
    const noLinks: typeof open = async (...args) => {
      const handle = await open(...args);
      const stat = handle.stat.bind(handle);
      return Object.assign(handle, {
        stat: async (options?: { bigint?: boolean }) => {
          const info = await stat({ bigint: true });
          return options?.bigint === true ? Object.assign(info, { nlink: 0n }) : info;
        },
      });
    };
    expect(await codeOf(readProjectFile(root, 'app/src/App.tsx', { open: noLinks }))).toBe(
      'file-unavailable',
    );
  });

  it('refuses a hard link, which may be a file outside the project', async () => {
    await link(join(base, 'outside.txt'), join(root, 'app', 'linked.txt'));
    expect(await codeOf(readProjectFile(root, 'app/linked.txt'))).toBe('file-unavailable');
  });

  // Creating a file symlink on Windows needs developer mode or an elevated shell.
  it.skipIf(process.platform === 'win32')(
    'refuses a file symlink that points outside the project or at a hidden file',
    async () => {
      await writeFile(join(root, '.env'), 'SECRET=1');
      await symlink(join(base, 'outside.txt'), join(root, 'app', 'escape.txt'));
      await symlink(join('..', '.env'), join(root, 'app', 'env.txt'));
      expect([
        await codeOf(readProjectFile(root, 'app/escape.txt')),
        await codeOf(readProjectFile(root, 'app/env.txt')),
      ]).toEqual(['file-unavailable', 'file-unavailable']);
    },
  );

  it.skipIf(process.platform === 'win32')('refuses a FIFO without blocking on it', async () => {
    execFileSync('mkfifo', [join(root, 'app', 'pipe.txt')]);
    expect(await codeOf(readProjectFile(root, 'app/pipe.txt'))).toBe('file-unavailable');
  });
});
