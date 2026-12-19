import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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

  it('refuses a hard link, which may be a file outside the project', async () => {
    await link(join(base, 'outside.txt'), join(root, 'app', 'linked.txt'));
    expect(await codeOf(readProjectFile(root, 'app/linked.txt'))).toBe('file-unavailable');
  });

  // Creating a symlink on Windows needs developer mode or an elevated shell.
  it.skipIf(process.platform === 'win32')(
    'refuses a symlink that points outside the project',
    async () => {
      await symlink(join(base, 'outside.txt'), join(root, 'app', 'escape.txt'));
      await symlink(base, join(root, 'app', 'up'));
      expect([
        await codeOf(readProjectFile(root, 'app/escape.txt')),
        await codeOf(readProjectFile(root, 'app/up/outside.txt')),
      ]).toEqual(['file-unavailable', 'file-unavailable']);
    },
  );
});
