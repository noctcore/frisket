import { execFileSync } from 'node:child_process';
import {
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  type CommentElement,
  CommentsFileSchema,
  type SidecarOutbound,
  SidecarOutboundSchema,
} from '@frisket/contracts';
import { ProviderRegistry } from '@frisket/providers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ProjectOperationError } from '../projects/errors.ts';
import { stubProjects } from '../projects/stub-projects.ts';
import { memorySettings } from '../settings/memory-settings.ts';
import { createSidecar } from '../sidecar.ts';
import { COMMENTS_FILE, COMMENTS_UNAVAILABLE, createCommentStore } from './comment-store.ts';

const ELEMENT: CommentElement = {
  stamp: 'src/sections/Header.tsx:18:9',
  index: 0,
  device: 'tablet',
  tag: 'button',
  component: null,
  text: '',
};

let root: string;
const file = (): string => join(root, '.frisket', COMMENTS_FILE);
const onDisk = async () => CommentsFileSchema.parse(JSON.parse(await readFile(file(), 'utf8')));

let ids = 0;
const options = {
  now: () => new Date('2026-12-19T10:00:00.000Z'),
  newId: () => `comment-${String((ids += 1))}`,
};

/** The project error code a call fails with. */
async function codeOf(call: Promise<unknown>): Promise<string> {
  const error = await call.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ProjectOperationError);
  return (error as ProjectOperationError).code;
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'frisket-comments-')));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the comment store', () => {
  it('keeps a comment across a restart: a new store reads it back from the file', async () => {
    const added = await createCommentStore(options).add(root, ELEMENT, 'Two bars read as pause.');
    // Another store is what a restarted sidecar has: nothing is kept in memory.
    const listed = await createCommentStore(options).list(root);
    expect(listed).toEqual([added]);
    expect(added).toMatchObject({ element: ELEMENT, sentAt: null, resolvedAt: null });
    expect((await onDisk()).comments).toEqual([added]);
  });

  it('resolving keeps the comment in the file with its time, and it can be opened again', async () => {
    const store = createCommentStore(options);
    const added = await store.add(root, ELEMENT, 'Fix the menu icon.');
    await store.resolve(root, added.id, true);
    const [kept] = (await onDisk()).comments;
    expect(kept).toMatchObject({ id: added.id, resolvedAt: '2026-12-19T10:00:00.000Z' });
    expect((await store.resolve(root, added.id, false)).resolvedAt).toBeNull();
  });

  it('marks sent comments without resolving them, and removes only on remove', async () => {
    const store = createCommentStore(options);
    const one = await store.add(root, ELEMENT, 'One');
    const two = await store.add(root, { ...ELEMENT, index: 1 }, 'Two');
    const sent = await store.markSent(root, [one.id]);
    expect(sent).toEqual([{ ...one, sentAt: '2026-12-19T10:00:00.000Z' }]);
    expect((await store.list(root)).map((comment) => comment.resolvedAt)).toEqual([null, null]);
    await store.remove(root, one.id);
    expect((await store.list(root)).map((comment) => comment.id)).toEqual([two.id]);
    expect(await codeOf(store.remove(root, one.id))).toBe('unknown-comment');
    expect(await codeOf(store.markSent(root, [one.id]))).toBe('unknown-comment');
  });

  it('refuses an unsafe stamp and a full project', async () => {
    const store = createCommentStore({ ...options, maxComments: 1 });
    expect(await codeOf(store.add(root, { ...ELEMENT, stamp: '../../etc/passwd:1:1' }, 'x'))).toBe(
      'invalid-input',
    );
    await store.add(root, ELEMENT, 'One');
    expect(await codeOf(store.add(root, ELEMENT, 'Two'))).toBe('comments-full');
  });

  it('refuses a damaged, oversized, wrong version or unsafe file, and never writes over it', async () => {
    await mkdir(join(root, '.frisket'));
    const store = createCommentStore({ ...options, maxBytes: 4096 });
    const good = { id: 'comment-x1', element: ELEMENT, text: 'x' };
    const dated = { createdAt: '2026-12-19T10:00:00.000Z', sentAt: null, resolvedAt: null };
    const cases = [
      '{ not json',
      JSON.stringify({ version: 2, comments: [] }),
      JSON.stringify({ version: 1, comments: [{ ...good, ...dated, extra: 1 }] }),
      JSON.stringify({
        version: 1,
        comments: [{ ...good, ...dated, element: { ...ELEMENT, stamp: '/abs/x.tsx:1:1' } }],
      }),
      JSON.stringify({ version: 1, comments: [] }).padEnd(5000, ' '),
    ];
    const failures: string[] = [];
    for (const text of cases) {
      await writeFile(file(), text);
      const listed = await store.list(root).then(
        () => 'read',
        (error: unknown) => (error as ProjectOperationError).code,
      );
      const added = await store.add(root, ELEMENT, 'y').then(
        () => 'written',
        (error: unknown) => (error as ProjectOperationError).message,
      );
      if (listed !== 'comments-unavailable' || added !== COMMENTS_UNAVAILABLE) failures.push(text);
      if ((await readFile(file(), 'utf8')) !== text) failures.push(`changed: ${text}`);
    }
    expect(failures).toEqual([]);
    expect(COMMENTS_UNAVAILABLE).not.toContain(root);
  });

  it('refuses a link in place of the file or the folder, and writes nothing through it', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'frisket-outside-'));
    try {
      const target = join(outside, 'victim.json');
      await writeFile(target, JSON.stringify({ version: 1, comments: [] }));
      await mkdir(join(root, '.frisket'));
      await symlink(target, file(), 'file');
      const store = createCommentStore(options);
      expect(await codeOf(store.list(root))).toBe('comments-unavailable');
      expect(await codeOf(store.add(root, ELEMENT, 'x'))).toBe('comments-unavailable');
      expect(await readFile(target, 'utf8')).toBe(JSON.stringify({ version: 1, comments: [] }));
      // A hard link to a file elsewhere is someone else's file too.
      await rm(file());
      await link(target, file());
      expect(await codeOf(store.list(root))).toBe('comments-unavailable');

      const other = await realpath(await mkdtemp(join(tmpdir(), 'frisket-comments-')));
      try {
        await symlink(
          outside,
          join(other, '.frisket'),
          process.platform === 'win32' ? 'junction' : 'dir',
        );
        expect(await codeOf(store.add(other, ELEMENT, 'x'))).toBe('comments-unavailable');
      } finally {
        await rm(other, { recursive: true, force: true });
      }
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('runs the calls of one project one at a time, so no add is lost', async () => {
    const store = createCommentStore(options);
    await Promise.all(['a', 'b', 'c', 'd'].map((text) => store.add(root, ELEMENT, text)));
    expect((await store.list(root)).map((comment) => comment.text).sort()).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it.skipIf(process.platform === 'win32')(
    'answers a FIFO in place of the file at once, and the next call still runs',
    { timeout: 3_000 },
    async () => {
      await mkdir(join(root, '.frisket'));
      execFileSync('mkfifo', [file()]);
      const store = createCommentStore(options);
      expect(await codeOf(store.list(root))).toBe('comments-unavailable');
      expect(await codeOf(store.add(root, ELEMENT, 'after'))).toBe('comments-unavailable');
    },
  );

  it('refuses hidden characters in a comment on add and on read', async () => {
    const store = createCommentStore(options);
    const hidden = `Looks fine${String.fromCodePoint(0xe0041)}`;
    expect(await codeOf(store.add(root, ELEMENT, hidden))).toBe('invalid-input');
    const ok = await store.add(root, ELEMENT, 'two\nlines\r\nand\ttab');
    expect(ok.text).toBe('two\nlines\r\nand\ttab');
    const raw = await readFile(file(), 'utf8');
    await writeFile(file(), raw.replace('two', `two${String.fromCodePoint(0xe0041)}`));
    expect(await codeOf(store.list(root))).toBe('comments-unavailable');
  });

  it('refuses the write when .frisket changed during it, and says nothing of paths', async () => {
    const real = await import('node:fs/promises');
    let calls = 0;
    const store = createCommentStore({
      ...options,
      lstat: ((path: string, opts?: object) => {
        const result = real.lstat(path, opts as never);
        if (!path.endsWith('.frisket')) return result;
        calls += 1;
        // The first look at the folder is before the write, the second after it: report another
        // inode then.
        return calls >= 2 ? result.then((info) => ({ dev: info.dev, ino: -1 })) : result;
      }) as never,
    });
    expect(await codeOf(store.add(root, ELEMENT, 'raced'))).toBe('comments-unavailable');
  });

  it('refuses the write when .frisket was swapped for a link before the write', async () => {
    const real = await import('node:fs/promises');
    const store = createCommentStore({
      ...options,
      lstat: ((path: string, opts?: object) =>
        real.lstat(path, opts as never).then((info) =>
          path.endsWith('.frisket')
            ? {
                isSymbolicLink: () => true,
                isDirectory: () => false,
                dev: info.dev,
                ino: info.ino,
              }
            : info,
        )) as never,
    });
    expect(await codeOf(store.add(root, ELEMENT, 'swapped'))).toBe('comments-unavailable');
    expect(await readdir(join(root, '.frisket'))).toEqual([]);
  });

  it('says why a comment with joined emoji is refused', async () => {
    const store = createCommentStore(options);
    const error = await store
      .add(root, ELEMENT, 'a\u{1F468}\u200d\u{1F469}')
      .catch((e: unknown) => e);
    expect((error as ProjectOperationError).message).toContain('hidden characters');
  });

  it('removes old leftover temp files of a write and keeps everything else', async () => {
    await mkdir(join(root, '.frisket'));
    const stale = join(root, '.frisket', '.comments.json.abc123def456.tmp');
    const fresh = join(root, '.frisket', '.comments.json.0123456789ab.tmp');
    const other = join(root, '.frisket', '.settings.json.abc123def456.tmp');
    for (const path of [stale, fresh, other]) await writeFile(path, 'x');
    const old = new Date(Date.now() - 5 * 60_000);
    await utimes(stale, old, old);
    await utimes(other, old, old);
    const store = createCommentStore({ ...options, now: () => new Date() });
    expect(await store.list(root)).toEqual([]);
    expect((await readdir(join(root, '.frisket'))).sort()).toEqual(
      ['.comments.json.0123456789ab.tmp', '.settings.json.abc123def456.tmp'].sort(),
    );
  });
});

describe('the comment methods, through the sidecar', () => {
  it('finds the project by id, keeps the file in .frisket and never names a path in an error', async () => {
    const out: SidecarOutbound[] = [];
    const sidecar = createSidecar(
      new ProviderRegistry(),
      {
        write: (line) => out.push(SidecarOutboundSchema.parse(JSON.parse(line))),
        log: () => undefined,
      },
      memorySettings(),
      stubProjects({ rootOf: () => Promise.resolve(root) }),
    );
    const request = async (id: string, method: string, params: unknown) => {
      await sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
      return out.find((message) => message.kind !== 'event' && message.id === id);
    };
    const added = await request('a', 'comments.add', {
      projectId: 'p1',
      element: ELEMENT,
      text: 'Fix the menu icon.',
    });
    expect(added).toMatchObject({
      kind: 'response',
      result: { comment: { text: 'Fix the menu icon.' } },
    });
    expect((await onDisk()).comments).toHaveLength(1);
    expect(await request('b', 'comments.list', { projectId: 'p1' })).toMatchObject({
      result: { comments: [{ text: 'Fix the menu icon.' }] },
    });
    // A stamp outside the project is refused by the schema-checked request or the store.
    const forged = await request('c', 'comments.add', {
      projectId: 'p1',
      element: { ...ELEMENT, stamp: '../../.ssh/id_rsa:1:1' },
      text: 'x',
    });
    expect(forged).toMatchObject({
      kind: 'error',
      error: { code: 'project-error', projectCode: 'invalid-input' },
    });
    await writeFile(file(), '{ damaged');
    const damaged = await request('d', 'comments.list', { projectId: 'p1' });
    expect(damaged).toMatchObject({
      kind: 'error',
      error: { code: 'project-error', projectCode: 'comments-unavailable' },
    });
    expect(JSON.stringify(damaged)).not.toContain(root);
    await sidecar.shutdown();
  });
});
