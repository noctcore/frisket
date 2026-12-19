import { appendFile, lstat, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { SessionIdSchema, type TranscriptLine, TranscriptLineSchema } from '@frisket/contracts';
import { PROJECT_LAYOUT } from '@frisket/core';

import { readBounded } from '../fs/bounded-read.ts';

/** The size at which a transcript file rotates: the next line starts a new file. */
export const TRANSCRIPT_MAX_BYTES = 2 * 1024 * 1024;
/** How many rotated files (`<session>.1.ndjson` to `<session>.3.ndjson`) are kept beside the live one. */
export const TRANSCRIPT_ROTATED_KEPT = 3;
/** The most transcript bytes a read loads, newest files first, so a long history stays cheap. */
export const TRANSCRIPT_READ_MAX_BYTES = 8 * 1024 * 1024;

export interface TranscriptRead {
  /** Every readable line of the project's kept transcript files, oldest first. */
  readonly lines: TranscriptLine[];
  /** Lines that were damaged and left out. */
  readonly skippedLines: number;
}

export interface TranscriptStoreOptions {
  readonly maxBytes?: number;
  readonly rotatedKept?: number;
  readonly readMaxBytes?: number;
  readonly log?: (message: string) => void;
}

export interface TranscriptStore {
  /** Append a line to the transcript of `sessionId`; rotates the file at the size cap. */
  append(projectRoot: string, sessionId: string, line: TranscriptLine): Promise<void>;
  /** Wait for every queued append of the project to land. */
  flush(projectRoot: string): Promise<void>;
  /** Wait for every queued append of every project to land, such as before the process exits. */
  settled(): Promise<void>;
  /** The project's stored conversation. Never throws: a missing or damaged file reads as empty. */
  read(projectRoot: string): Promise<TranscriptRead>;
  /** Delete every transcript of the project. */
  remove(projectRoot: string): Promise<void>;
}

const FILE_PATTERN = /^([A-Za-z0-9][A-Za-z0-9_-]{0,127})(?:\.(\d+))?\.ndjson$/;

/**
 * The transcripts folder of a project, created when `create` is set. A link in place of
 * `.frisket` or `transcripts` is refused, so a hand-made link cannot send writes (or the delete
 * on removal) outside the project.
 */
async function transcriptsDir(projectRoot: string, create: boolean): Promise<string | null> {
  let current = projectRoot;
  for (const segment of PROJECT_LAYOUT.transcripts) {
    current = join(current, segment);
    const info = await lstat(current).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null;
      throw error;
    });
    if (info === null) {
      if (!create) return null;
      await mkdir(current);
    } else if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(`${current} is not a plain folder`);
    }
  }
  return current;
}

const fileName = (sessionId: string, generation: number): string =>
  generation === 0 ? `${sessionId}.ndjson` : `${sessionId}.${String(generation)}.ndjson`;

/**
 * Transcripts on disk: one NDJSON file per provider session in `.frisket/transcripts`, a line
 * per event, bounded by rotation. Appends of one project run in order. A failed write is logged
 * and dropped: losing a transcript line never stops the conversation.
 */
export function createTranscriptStore(options: TranscriptStoreOptions = {}): TranscriptStore {
  const maxBytes = options.maxBytes ?? TRANSCRIPT_MAX_BYTES;
  const rotatedKept = options.rotatedKept ?? TRANSCRIPT_ROTATED_KEPT;
  const readMaxBytes = options.readMaxBytes ?? TRANSCRIPT_READ_MAX_BYTES;
  const log = options.log ?? (() => undefined);
  /** The tail of each project's append queue. */
  const queues = new Map<string, Promise<void>>();
  /** The size of each live file, known after its first append in this process. */
  const sizes = new Map<string, number>();

  async function rotate(dir: string, sessionId: string): Promise<void> {
    await rm(join(dir, fileName(sessionId, rotatedKept)), { force: true });
    for (let generation = rotatedKept - 1; generation >= 0; generation -= 1) {
      await rename(
        join(dir, fileName(sessionId, generation)),
        join(dir, fileName(sessionId, generation + 1)),
      ).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw error;
      });
    }
  }

  async function write(projectRoot: string, sessionId: string, line: TranscriptLine) {
    const dir = await transcriptsDir(projectRoot, true);
    if (dir === null) return;
    const path = join(dir, fileName(sessionId, 0));
    const text = `${JSON.stringify(line)}\n`;
    const bytes = Buffer.byteLength(text);
    let size = sizes.get(path);
    size ??= (await stat(path).catch(() => null))?.size ?? 0;
    if (size > 0 && size + bytes > maxBytes) {
      await rotate(dir, sessionId);
      size = 0;
    }
    await appendFile(path, text, 'utf8');
    sizes.set(path, size + bytes);
  }

  const enqueue = (projectRoot: string, task: () => Promise<void>): Promise<void> => {
    const next = (queues.get(projectRoot) ?? Promise.resolve())
      .then(task)
      .catch((error: unknown) => {
        log(`sidecar: a transcript line was not saved: ${String(error)}`);
      });
    queues.set(projectRoot, next);
    return next;
  };

  const flush = (projectRoot: string): Promise<void> =>
    enqueue(projectRoot, () => Promise.resolve());

  return {
    append(projectRoot, sessionId, line) {
      if (!SessionIdSchema.safeParse(sessionId).success) {
        log('sidecar: a transcript line was dropped: the session id is not usable as a file name');
        return Promise.resolve();
      }
      return enqueue(projectRoot, () => write(projectRoot, sessionId, line));
    },

    flush,
    settled: async () => {
      await Promise.all([...queues.values()]);
    },

    async read(projectRoot) {
      await flush(projectRoot);
      try {
        const dir = await transcriptsDir(projectRoot, false);
        if (dir === null) return { lines: [], skippedLines: 0 };
        const files: { name: string; mtime: number; size: number }[] = [];
        for (const name of await readdir(dir)) {
          if (!FILE_PATTERN.test(name)) continue;
          const info = await stat(join(dir, name)).catch(() => null);
          if (info?.isFile() === true) files.push({ name, mtime: info.mtimeMs, size: info.size });
        }
        files.sort((a, b) => b.mtime - a.mtime);
        const perFile: TranscriptLine[][] = [];
        let skippedLines = 0;
        let budget = readMaxBytes;
        for (const file of files) {
          if (file.size > budget) continue;
          budget -= file.size;
          const read = await readBounded(join(dir, file.name), file.size + 1).catch(() => null);
          if (read === null || 'tooLarge' in read) continue;
          const kept: TranscriptLine[] = [];
          for (const raw of read.text.split('\n')) {
            if (raw.trim().length === 0) continue;
            const parsed = parseLine(raw);
            if (parsed === null) skippedLines += 1;
            else kept.push(parsed);
          }
          perFile.push(kept);
        }
        // Files were read newest first; the lines' own timestamps put the conversation in order.
        // The sort is stable, so lines with one timestamp keep their file order.
        const lines = perFile.reverse().flat();
        lines.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
        return { lines, skippedLines };
      } catch (error) {
        log(`sidecar: the transcript could not be read: ${String(error)}`);
        return { lines: [], skippedLines: 0 };
      }
    },

    async remove(projectRoot) {
      await flush(projectRoot);
      const dir = await transcriptsDir(projectRoot, false);
      if (dir === null) return;
      await rm(dir, { recursive: true, force: true });
      for (const path of [...sizes.keys()]) if (path.startsWith(dir)) sizes.delete(path);
    },
  };
}

function parseLine(raw: string): TranscriptLine | null {
  try {
    const parsed = TranscriptLineSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
