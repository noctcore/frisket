import {
  appendFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TranscriptLine } from '@frisket/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createTranscriptStore,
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
    expect((await readdir(dir())).sort()).toEqual(['s1.ndjson', 's2.ndjson']);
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
    const names = (await readdir(dir())).sort();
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
    expect((await readdir(dir())).sort()).toEqual(['s1.1.ndjson', 's1.ndjson']);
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
});
