import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { SessionIdSchema, type TranscriptLine, TranscriptLineSchema } from '@frisket/contracts';
import { PROJECT_LAYOUT } from '@frisket/core';

import { readBounded } from '../fs/bounded-read.ts';

/** The size at which a transcript file rotates: the next line starts a new file. */
export const TRANSCRIPT_MAX_BYTES = 2 * 1024 * 1024;
/** How many rotated files (`<session>.1.ndjson` to `<session>.3.ndjson`) are kept beside the live one. */
export const TRANSCRIPT_ROTATED_KEPT = 3;
/** A text longer than this is cut when a line is written, so one line cannot fill the budget. */
export const TRANSCRIPT_TEXT_MAX_CHARS = 32 * 1024;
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
  if (create) await keepOutOfGit(current);
  return current;
}

const IGNORE_FILE = '.gitignore';

/**
 * A transcript holds prompts, whole files the agent wrote and what its tools read (a `.env`, say),
 * so the folder ignores itself: `git add .` in the project never commits it, whatever the
 * project's own `.gitignore` says (an imported project may have none).
 */
async function keepOutOfGit(dir: string): Promise<void> {
  const path = join(dir, IGNORE_FILE);
  // `wx` creates the file or fails when anything (a link included) is already there.
  const created = await writeFile(path, IGNORE_RULE, { flag: 'wx' }).then(
    () => true,
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'EEXIST') throw error;
      return false;
    },
  );
  if (created) return;
  // Something is there. Git ignores a symlinked or empty .gitignore, so only a regular file
  // holding exactly the rule is accepted; a regular file with other content is rewritten.
  const handle = await open(path, openFlags(constants.O_RDWR, 0), 0o600);
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.nlink > 1n) throw new Error(`${path} is not a regular file`);
    // Windows has no O_NOFOLLOW: the name must still be the very file that was opened, not a
    // link to it, which the open would have followed.
    const named = await lstat(path, { bigint: true });
    if (!named.isFile() || named.ino !== info.ino || named.dev !== info.dev) {
      throw new Error(`${path} is not a regular file`);
    }
    // The file is the agent's to write, so never read more than the rule's own length.
    const ruleBytes = Buffer.byteLength(IGNORE_RULE);
    if (info.size === BigInt(ruleBytes)) {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(ruleBytes), 0, ruleBytes, 0);
      if (bytesRead === ruleBytes && buffer.toString('utf8') === IGNORE_RULE) return;
    }
    await handle.truncate(0);
    await handle.write(IGNORE_RULE, 0, 'utf8');
  } finally {
    await handle.close();
  }
}

const IGNORE_RULE = '*\n';

const openFlags = (access: number, extra: number): number =>
  access | extra | ((constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0);

/**
 * Write to a regular file with one link only. On POSIX the open itself refuses a symlink
 * (`O_NOFOLLOW`), so nothing can swap one in between a check and the write. Windows has no such
 * flag: the caller's `lstat` check leaves a short window there. The open handle is checked on
 * every OS: a file with more than one hard link is refused, since it may be someone else's file.
 */
async function writeRegular(path: string, text: string, extra: number): Promise<void> {
  const handle = await open(path, openFlags(constants.O_WRONLY, extra), 0o600);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink > 1) throw new Error(`${path} is not a regular file`);
    await handle.writeFile(text, 'utf8');
  } finally {
    await handle.close();
  }
}

/** Append to a regular file, creating it; see {@link writeRegular} for the checks. */
const appendRegular = (path: string, text: string): Promise<void> =>
  writeRegular(path, text, constants.O_APPEND | constants.O_CREAT);

/** True when `path` is a regular file (not a link, junction or other reparse point). */
async function isRegularFile(path: string): Promise<boolean | null> {
  const info = await lstat(path).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null;
    throw error;
  });
  return info === null ? null : info.isFile();
}

/** Cut every long string of a line, so one huge tool result cannot fill a file. */
function shortened(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.length > TRANSCRIPT_TEXT_MAX_CHARS
      ? `${value.slice(0, TRANSCRIPT_TEXT_MAX_CHARS)}... [cut]`
      : value;
  }
  if (Array.isArray(value)) return value.map(shortened);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shortened(item)]));
  }
  return value;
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
    // A link planted at the file name would send the append somewhere else: refuse it.
    if ((await isRegularFile(path)) === false) {
      throw new Error(`${path} is not a regular file`);
    }
    let text = `${JSON.stringify(line)}\n`;
    if (text.length > TRANSCRIPT_TEXT_MAX_CHARS) text = `${JSON.stringify(shortened(line))}\n`;
    const bytes = Buffer.byteLength(text);
    if (bytes > maxBytes) throw new Error('a line is larger than the transcript file bound');
    let size = sizes.get(path);
    size ??= (await lstat(path).catch(() => null))?.size ?? 0;
    if (size > 0 && size + bytes > maxBytes) {
      await rotate(dir, sessionId);
      size = 0;
    }
    await appendRegular(path, text);
    sizes.set(path, size + bytes);
  }

  /** Roots being removed: nothing is written there until the delete is done. */
  const removing = new Set<string>();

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
      return enqueue(projectRoot, () =>
        removing.has(projectRoot) ? Promise.resolve() : write(projectRoot, sessionId, line),
      );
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
          // lstat: a link or junction named like a transcript is skipped, never followed.
          const info = await lstat(join(dir, name)).catch(() => null);
          if (info?.isFile() === true) files.push({ name, mtime: info.mtimeMs, size: info.size });
        }
        files.sort((a, b) => b.mtime - a.mtime);
        const perFile: TranscriptLine[][] = [];
        let skippedLines = 0;
        let budget = readMaxBytes;
        for (const file of files) {
          // Stop at the first file that does not fit: skipping it would leave a hole.
          if (file.size > budget) break;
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
      removing.add(projectRoot);
      try {
        await flush(projectRoot);
        const dir = await transcriptsDir(projectRoot, false);
        if (dir === null) return;
        await rm(dir, { recursive: true, force: true });
        for (const path of [...sizes.keys()]) if (path.startsWith(dir)) sizes.delete(path);
      } finally {
        removing.delete(projectRoot);
      }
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
