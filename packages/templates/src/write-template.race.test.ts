import type * as Fsp from 'node:fs/promises';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LANDING_TEMPLATE, writeTemplate } from './index.ts';

/** Hooks that run around the writer's `open` and `close`, to change the tree mid write. */
const hooks = vi.hoisted(() => ({
  beforeOpen: null as ((path: string) => Promise<void>) | null,
  afterClose: null as ((path: string) => Promise<void>) | null,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof Fsp>();
  const open: typeof actual.open = async (path, flags, mode) => {
    await hooks.beforeOpen?.(String(path));
    const handle = await actual.open(path, flags, mode);
    const close = handle.close.bind(handle);
    handle.close = async () => {
      await close();
      await hooks.afterClose?.(String(path));
    };
    return handle;
  };
  return { ...actual, open };
});

let dir: string;
let projectRoot: string;
let sourceRoot: string;
let outside: string;
let appRoot: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frisket-templates-race-'));
  projectRoot = join(dir, 'project');
  appRoot = join(projectRoot, 'app');
  sourceRoot = join(dir, 'source');
  outside = join(dir, 'outside');
  await mkdir(projectRoot);
  await mkdir(join(sourceRoot, 'nested'), { recursive: true });
  await mkdir(outside);
  await writeFile(join(sourceRoot, 'package.json'), '{ "name": "x" }');
  for (const page of ['a.html', 'b.html', 'page.html']) {
    await writeFile(join(sourceRoot, 'nested', page), page);
  }
});

afterEach(async () => {
  hooks.beforeOpen = null;
  hooks.afterClose = null;
  await rm(dir, { recursive: true, force: true });
});

const write = (files: readonly string[]) =>
  writeTemplate({
    template: { ...LANDING_TEMPLATE, files, fill: [] },
    projectRoot,
    projectName: 'A',
    projectId: 'p1',
    sourceRoot,
  });

/** Move the writer's `app/nested` away and put a link to the outside folder in its place. */
async function swapNestedForLink(): Promise<void> {
  await rename(join(appRoot, 'nested'), join(appRoot, 'moved'));
  // A junction needs no extra privilege on Windows; the type is ignored elsewhere.
  await symlink(outside, join(appRoot, 'nested'), 'junction');
}

/** Run `action` once, the first time a path ending in `suffix` passes the hook. */
function once(suffix: string, action: () => Promise<void>): (path: string) => Promise<void> {
  let done = false;
  return async (path) => {
    if (done || !path.endsWith(join('nested', suffix))) return;
    done = true;
    await action();
  };
}

describe('writeTemplate when the tree changes while it writes', () => {
  it('leaves everything in place when a folder was swapped for a link before cleanup', async () => {
    await writeFile(join(outside, 'page.html'), 'outside');
    hooks.beforeOpen = once('page.html', swapNestedForLink);

    const result = await write(['package.json', 'nested/a.html', 'nested/page.html']);

    expect(result).toMatchObject({
      ok: false,
      code: 'write-failed',
      leftFiles: ['package.json', 'nested/a.html'],
    });
    expect(await readFile(join(outside, 'page.html'), 'utf8')).toBe('outside');
    expect(await readFile(join(appRoot, 'moved', 'a.html'), 'utf8')).toBe('a.html');
  });

  it('stops before a later write can follow a swapped folder outside app/', async () => {
    hooks.afterClose = once('a.html', swapNestedForLink);

    const result = await write(['package.json', 'nested/a.html', 'nested/b.html']);

    expect(result).toMatchObject({
      ok: false,
      code: 'folder-changed',
      leftFiles: ['package.json', 'nested/a.html'],
    });
    expect(await readdir(outside)).toEqual([]);
  });

  it('refuses a folder level it did not make, such as a link placed before it', async () => {
    hooks.afterClose = async (path) => {
      if (!path.endsWith('package.json') || hooks.afterClose === null) return;
      hooks.afterClose = null;
      await symlink(outside, join(appRoot, 'nested'), 'junction');
    };

    const result = await write(['package.json', 'nested/a.html']);

    expect(result).toMatchObject({
      ok: false,
      code: 'folder-changed',
      leftFiles: ['package.json'],
    });
    expect(await readdir(outside)).toEqual([]);
  });

  it('reports a folder swapped during the last write instead of success', async () => {
    hooks.afterClose = once('b.html', swapNestedForLink);

    const result = await write(['package.json', 'nested/a.html', 'nested/b.html']);

    expect(result).toMatchObject({
      ok: false,
      code: 'folder-changed',
      leftFiles: ['package.json', 'nested/a.html', 'nested/b.html'],
    });
  });

  it('never removes a file someone else put in a folder it made', async () => {
    let opens = 0;
    hooks.beforeOpen = async (path) => {
      if (!path.endsWith(join('nested', 'a.html')) || (opens += 1) !== 2) return;
      await writeFile(join(appRoot, 'nested', 'foreign.txt'), 'theirs');
    };

    const result = await write(['package.json', 'nested/a.html', 'nested/a.html']);

    expect(result).toMatchObject({ ok: false, code: 'write-failed' });
    expect(result).not.toHaveProperty('leftFiles');
    expect(await readFile(join(appRoot, 'nested', 'foreign.txt'), 'utf8')).toBe('theirs');
    expect(await readdir(join(appRoot, 'nested'))).toEqual(['foreign.txt']);
  });

  it('keeps a file that replaced one it wrote', async () => {
    hooks.afterClose = once('a.html', async () => {
      await rename(join(appRoot, 'nested', 'a.html'), join(appRoot, 'nested', 'a.kept'));
      await writeFile(join(appRoot, 'nested', 'a.html'), 'replacement');
    });

    const result = await write(['package.json', 'nested/a.html', 'nested/a.html']);

    expect(result).toMatchObject({ ok: false, code: 'write-failed', leftFiles: ['nested/a.html'] });
    expect(await readFile(join(appRoot, 'nested', 'a.html'), 'utf8')).toBe('replacement');
    expect(await readdir(projectRoot)).toEqual(['app']);
  });
});
