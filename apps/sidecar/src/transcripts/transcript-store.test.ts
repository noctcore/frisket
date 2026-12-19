import {
  appendFile,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { execFile } from 'node:child_process';
import type { FileHandle } from 'node:fs/promises';
import { open as openFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import type { TranscriptLine } from '@frisket/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createTranscriptStore,
  TRANSCRIPT_TEXT_MAX_CHARS,
  TRANSCRIPT_MAX_BYTES,
  TRANSCRIPT_ROTATED_KEPT,
} from './transcript-store.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'frisket-transcripts-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const files = async (): Promise<string[]> =>
  (await readdir(dir())).filter((name) => name !== '.gitignore').sort();

const dir = (): string => join(root, '.frisket', 'transcripts');

const notice = (second: number, text = 'hello'): TranscriptLine => ({
  kind: 'notice',
  at: new Date(Date.UTC(2026, 11, 19, 10, 0, second)).toISOString(),
  sessionId: 's1',
  text,
});

describe('transcript store', () => {
  it('documents its bounds', () => {
    expect(TRANSCRIPT_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(TRANSCRIPT_ROTATED_KEPT).toBe(3);
  });

  it('appends lines to one file per session and reads them back in order', async () => {
    const store = createTranscriptStore();
    await store.append(root, 's1', notice(1, 'a'));
    await store.append(root, 's1', notice(2, 'b'));
    await store.append(root, 's2', notice(3, 'c'));
    expect(await files()).toEqual(['s1.ndjson', 's2.ndjson']);
    const read = await store.read(root);
    expect(read.skippedLines).toBe(0);
    expect(read.lines.map((line) => (line.kind === 'notice' ? line.text : ''))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('skips a corrupt or foreign line and keeps the rest', async () => {
    const store = createTranscriptStore();
    await store.append(root, 's1', notice(1, 'a'));
    await appendFile(
      join(dir(), 's1.ndjson'),
      'not json\n{"kind":"mystery"}\n\n{"kind":"notice"\n',
    );
    await store.append(root, 's1', notice(2, 'b'));
    const read = await store.read(root);
    expect(read.lines).toHaveLength(2);
    expect(read.skippedLines).toBe(3);
  });

  it('reads an empty project, an unreadable name and a stray file as empty', async () => {
    const store = createTranscriptStore();
    expect(await store.read(root)).toEqual({ lines: [], skippedLines: 0 });
    await mkdir(dir(), { recursive: true });
    await writeFile(join(dir(), 'notes.txt'), 'x');
    expect(await store.read(root)).toEqual({ lines: [], skippedLines: 0 });
  });

  it('rotates at the size cap and keeps only the newest rotated files', async () => {
    const store = createTranscriptStore({ maxBytes: 400, rotatedKept: 2 });
    for (let at = 0; at < 30; at += 1)
      await store.append(root, 's1', notice(at, `line-${String(at)}`));
    const names = await files();
    expect(names).toEqual(['s1.1.ndjson', 's1.2.ndjson', 's1.ndjson']);
    for (const name of names) {
      expect((await readFile(join(dir(), name), 'utf8')).length).toBeLessThanOrEqual(400);
    }
    const { lines } = await store.read(root);
    const texts = lines.map((line) => (line.kind === 'notice' ? line.text : ''));
    // The newest line is kept, the oldest was dropped by rotation, and what stays is in order.
    expect(texts.at(-1)).toBe('line-29');
    expect(texts).not.toContain('line-0');
    expect(texts).toEqual([...texts].sort((a, b) => Number(a.slice(5)) - Number(b.slice(5))));
  });

  it('keeps appending after a restart, counting what is already in the file', async () => {
    await createTranscriptStore({ maxBytes: 300 }).append(root, 's1', notice(1, 'x'.repeat(150)));
    const again = createTranscriptStore({ maxBytes: 300 });
    await again.append(root, 's1', notice(2, 'y'.repeat(150)));
    expect(await files()).toEqual(['s1.1.ndjson', 's1.ndjson']);
  });

  it('refuses a session id that is not a safe file name', async () => {
    const logs: string[] = [];
    const store = createTranscriptStore({ log: (message) => logs.push(message) });
    await store.append(root, '../escape', notice(1));
    await expect(readdir(join(root, '.frisket'))).rejects.toThrow();
    expect(logs).toHaveLength(1);
  });

  it('removes every transcript and tolerates a project that has none', async () => {
    const store = createTranscriptStore();
    await store.remove(root);
    await store.append(root, 's1', notice(1));
    await store.remove(root);
    expect(await readdir(join(root, '.frisket'))).toEqual([]);
    expect(await store.read(root)).toEqual({ lines: [], skippedLines: 0 });
  });

  it('does not write or delete through a link in place of the transcripts folder', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'frisket-outside-'));
    try {
      await writeFile(join(outside, 'keep.txt'), 'keep');
      await mkdir(join(root, '.frisket'));
      await symlink(outside, dir(), process.platform === 'win32' ? 'junction' : 'dir');
      const logs: string[] = [];
      const store = createTranscriptStore({ log: (message) => logs.push(message) });
      await store.append(root, 's1', notice(1));
      expect(await readdir(outside)).toEqual(['keep.txt']);
      expect(logs).toHaveLength(1);
      await expect(store.remove(root)).rejects.toThrow();
      expect(await readdir(outside)).toEqual(['keep.txt']);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('loads only the newest files within the read budget', async () => {
    const store = createTranscriptStore({ readMaxBytes: 300 });
    await store.append(root, 'old', notice(1, 'o'.repeat(200)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await store.append(root, 'new', notice(2, 'n'.repeat(200)));
    const { lines } = await store.read(root);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'notice', text: 'n'.repeat(200) });
  });

  it('keeps the transcripts folder out of git, whatever the project ignores', async () => {
    const git = promisify(execFile);
    await git('git', ['init', '-q'], { cwd: root });
    const store = createTranscriptStore();
    await store.append(root, 's1', notice(1));
    expect(await readFile(join(dir(), '.gitignore'), 'utf8')).toBe('*\n');
    // check-ignore exits 0 and prints the path when it is ignored, and the rule file is ignored too.
    const checked = await git('git', ['check-ignore', '.frisket/transcripts/s1.ndjson'], {
      cwd: root,
    });
    expect(checked.stdout.trim()).toBe('.frisket/transcripts/s1.ndjson');
    // The ignore file is not read back as a transcript, and removal deletes it with the rest.
    expect(await store.read(root)).toMatchObject({ skippedLines: 0 });
    await store.remove(root);
    await expect(readFile(join(dir(), '.gitignore'), 'utf8')).rejects.toThrow();
  });

  it('refuses to append through a link planted at the transcript file, and skips it on read', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'frisket-outside-'));
    try {
      const target = join(outside, 'victim.txt');
      await writeFile(target, 'keep\n');
      await mkdir(dir(), { recursive: true });
      await symlink(target, join(dir(), 's1.ndjson'), 'file');
      const logs: string[] = [];
      const store = createTranscriptStore({ log: (message) => logs.push(message) });
      await store.append(root, 's1', notice(1));
      expect(await readFile(target, 'utf8')).toBe('keep\n');
      expect(logs).toHaveLength(1);
      await writeFile(join(outside, 'forged.ndjson'), `${JSON.stringify(notice(2, 'forged'))}\n`);
      await symlink(join(outside, 'forged.ndjson'), join(dir(), 's2.ndjson'), 'file');
      expect(await store.read(root)).toEqual({ lines: [], skippedLines: 0 });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('cuts a huge string so one line cannot fill the budget, and rejects one that cannot fit', async () => {
    const logs: string[] = [];
    const tiny = createTranscriptStore({ maxBytes: 4096, log: (message) => logs.push(message) });
    await tiny.append(root, 'tiny', notice(1, 'x'.repeat(TRANSCRIPT_TEXT_MAX_CHARS * 2)));
    expect(logs).toHaveLength(1);
    const store = createTranscriptStore({ maxBytes: 100_000 });
    await store.append(root, 's1', notice(1, 'x'.repeat(TRANSCRIPT_TEXT_MAX_CHARS * 2)));
    const { lines } = await store.read(root);
    const text = lines[0]?.kind === 'notice' ? lines[0].text : '';
    expect(text.length).toBeLessThan(TRANSCRIPT_TEXT_MAX_CHARS * 2);
    expect(text.endsWith('[cut]')).toBe(true);
  });

  it('stops at the first file the read budget cannot hold instead of leaving a hole', async () => {
    const store = createTranscriptStore({ readMaxBytes: 700 });
    await store.append(root, 'old', notice(1, 'o'.repeat(100)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await store.append(root, 'mid', notice(2, 'm'.repeat(600)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await store.append(root, 'new', notice(3, 'n'.repeat(100)));
    const texts = (await store.read(root)).lines.map((line) =>
      line.kind === 'notice' ? line.text[0] : '',
    );
    // "mid" does not fit after "new"; "old" would, but reading it would skip over the hole.
    expect(texts).toEqual(['n']);
  });

  it('writes nothing for a root while it is being removed', async () => {
    const store = createTranscriptStore();
    await store.append(root, 's1', notice(1));
    const removal = store.remove(root);
    await store.append(root, 's1', notice(2, 'late'));
    await removal;
    expect(await readdir(join(root, '.frisket'))).toEqual([]);
  });

  it('refuses a transcript file that is hard linked to another file', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'frisket-outside-'));
    try {
      const target = join(outside, 'victim.txt');
      await writeFile(target, 'keep\n');
      await mkdir(dir(), { recursive: true });
      await link(target, join(dir(), 's1.ndjson'));
      const logs: string[] = [];
      const store = createTranscriptStore({ log: (message) => logs.push(message) });
      await store.append(root, 's1', notice(1));
      expect(await readFile(target, 'utf8')).toBe('keep\n');
      expect(logs).toHaveLength(1);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('rewrites a huge .gitignore without reading it', async () => {
    const store = createTranscriptStore();
    await store.append(root, 's1', notice(1));
    await store.settled();
    await writeFile(join(dir(), '.gitignore'), 'x'.repeat(4 * 1024 * 1024));
    const probe = await openFile(join(dir(), '.gitignore'));
    const proto = Object.getPrototypeOf(probe) as FileHandle;
    await probe.close();
    const spy = vi.spyOn(proto, 'readFile');
    await store.append(root, 's1', notice(2));
    await store.settled();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(await readFile(join(dir(), '.gitignore'), 'utf8')).toBe('*\n');
  });

  it('rewrites an empty or wrong .gitignore and refuses a linked one', async () => {
    const store = createTranscriptStore();
    await mkdir(dir(), { recursive: true });
    await writeFile(join(dir(), '.gitignore'), '');
    await store.append(root, 's1', notice(1));
    expect(await readFile(join(dir(), '.gitignore'), 'utf8')).toBe('*\n');
    await writeFile(join(dir(), '.gitignore'), '# something longer than the rule\n');
    await store.append(root, 's1', notice(2));
    expect(await readFile(join(dir(), '.gitignore'), 'utf8')).toBe('*\n');

    await rm(join(dir(), '.gitignore'));
    const outside = await mkdtemp(join(tmpdir(), 'frisket-outside-'));
    try {
      await writeFile(join(outside, 'ignore'), '# nothing\n');
      await symlink(join(outside, 'ignore'), join(dir(), '.gitignore'), 'file');
      const logs: string[] = [];
      const guarded = createTranscriptStore({ log: (message) => logs.push(message) });
      await guarded.append(root, 's2', notice(2));
      expect(logs).toHaveLength(1);
      expect(await readFile(join(outside, 'ignore'), 'utf8')).toBe('# nothing\n');
      expect(await readdir(dir())).not.toContain('s2.ndjson');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
