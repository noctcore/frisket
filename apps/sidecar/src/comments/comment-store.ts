import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  type CommentElement,
  COMMENT_HIDDEN_CHARACTERS_MESSAGE,
  commentHasHiddenCharacters,
  CommentTextSchema,
  COMMENTS_FILE_MAX_BYTES,
  COMMENTS_FILE_VERSION,
  COMMENTS_MAX,
  type CommentsFile,
  CommentsFileSchema,
  type ElementComment,
} from '@frisket/contracts';
import { parseSourceStamp, PROJECT_LAYOUT, stampProjectPath } from '@frisket/core';

import { writeFileAtomic } from '../fs/atomic-write.ts';
import { readBoundedBytes } from '../fs/bounded-read.ts';
import { ProjectOperationError } from '../projects/errors.ts';
import { now as clockNow } from '../clock.ts';

/** The comments file's name inside the project's `.frisket` folder. */
export const COMMENTS_FILE = 'comments.json';

/** Said for a comments file that cannot be used; it never names the path. */
export const COMMENTS_UNAVAILABLE =
  'The comments file of this project cannot be read: it is damaged, too large, from another version, a link or not a plain file. Nothing was written over it.';

export interface CommentStoreOptions {
  readonly now?: () => Date;
  readonly newId?: () => string;
  /** The largest file read or written, in bytes. */
  readonly maxBytes?: number;
  /** The most comments a project keeps. */
  readonly maxComments?: number;
  /** The native `lstat` unless a test swaps one in; it checks that `.frisket` stayed the same. */
  readonly lstat?: typeof lstat;
}

/**
 * The comments pinned to elements of a project's proofs, in `.frisket/comments.json`. Every call
 * reads the file again, so a comment survives a reload and a restart; the calls of one project
 * run one at a time, so two writes never lose each other's change.
 */
export interface CommentStore {
  list(root: string): Promise<ElementComment[]>;
  add(root: string, element: CommentElement, text: string): Promise<ElementComment>;
  /** Resolves a comment (it stays in the file) or, with `resolved` false, opens it again. */
  resolve(root: string, commentId: string, resolved: boolean): Promise<ElementComment>;
  remove(root: string, commentId: string): Promise<void>;
  /** Records that the comments went to the agent; they stay open. */
  markSent(root: string, commentIds: readonly string[]): Promise<ElementComment[]>;
}

const unavailable = (): ProjectOperationError =>
  new ProjectOperationError('comments-unavailable', COMMENTS_UNAVAILABLE);

const unknownComment = (): ProjectOperationError =>
  new ProjectOperationError('unknown-comment', 'No comment with this id is in the project.');

/** True when the stamp reads as a safe project path through the shared parser. */
export function stampIsSafe(stamp: string): boolean {
  const parsed = parseSourceStamp(stamp);
  return parsed !== null && stampProjectPath(parsed) !== null;
}

const NO_FOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
/** A FIFO opened for reading would block until a writer comes; this open returns at once. */
const NON_BLOCK = (constants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0;

/** A temp file left by a write that never finished is removed after this long. */
const STALE_TEMP_MS = 60_000;
const STALE_TEMP = /^\.comments\.json\.[0-9a-f]+\.tmp$/;

const missing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';

/**
 * The project's `.frisket` folder, or null when there is none and `create` is off. A link or a
 * file in its place is refused, so a hand-made link cannot send a write outside the project.
 */
async function dataFolder(root: string, create: boolean): Promise<string | null> {
  const folder = join(root, ...PROJECT_LAYOUT.data);
  const info = await lstat(folder).catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
  if (info === null) {
    if (!create) return null;
    await mkdir(folder);
    return folder;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) throw unavailable();
  return folder;
}

/** Removes temp files an interrupted write left in `.frisket`: plain files only, never links. */
async function removeStaleTemps(root: string, nowMs: number): Promise<void> {
  const folder = await dataFolder(root, false);
  if (folder === null) return;
  const names = await readdir(folder).catch(() => [] as string[]);
  for (const name of names) {
    if (!STALE_TEMP.test(name)) continue;
    const path = join(folder, name);
    const info = await lstat(path).catch(() => null);
    if (info === null || !info.isFile() || nowMs - info.mtimeMs < STALE_TEMP_MS) continue;
    await rm(path, { force: true }).catch(() => undefined);
  }
}

/** The comments the file holds, checked whole; an empty list when there is no file yet. */
async function readComments(root: string, maxBytes: number): Promise<ElementComment[]> {
  const folder = await dataFolder(root, false);
  if (folder === null) return [];
  const path = join(folder, COMMENTS_FILE);
  // The open itself refuses a final link where the platform can; the checks below cover the rest.
  const handle = await open(path, constants.O_RDONLY | NO_FOLLOW | NON_BLOCK).catch(
    (error: unknown) => {
      if (missing(error)) return null;
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === 'ELOOP' || code === 'ENXIO') throw unavailable();
      throw error;
    },
  );
  if (handle === null) return [];
  let bytes: Buffer | null;
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || info.nlink > 1n) throw unavailable();
    // Windows has no O_NOFOLLOW: the name must still be the file that was opened, not a link.
    const named = await lstat(path, { bigint: true });
    if (!named.isFile() || named.ino !== info.ino || named.dev !== info.dev) throw unavailable();
    bytes = await readBoundedBytes(handle, maxBytes);
  } finally {
    await handle.close();
  }
  if (bytes === null) throw unavailable();
  let json: unknown;
  try {
    json = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw unavailable();
  }
  const parsed = CommentsFileSchema.safeParse(json);
  if (!parsed.success) throw unavailable();
  const { comments } = parsed.data;
  // The stamps came from a page: each must still read as a safe project path, and ids are unique.
  const ids = new Set(comments.map((comment) => comment.id));
  if (ids.size !== comments.length) throw unavailable();
  if (!comments.every((comment) => stampIsSafe(comment.element.stamp))) throw unavailable();
  return comments;
}

/** Writes the comments whole, so a reader sees the old file or the new one. */
async function writeComments(
  root: string,
  comments: readonly ElementComment[],
  maxBytes: number,
  statFolder: typeof lstat,
): Promise<void> {
  const file: CommentsFile = { version: COMMENTS_FILE_VERSION, comments: [...comments] };
  const text = `${JSON.stringify(CommentsFileSchema.parse(file), null, 2)}\n`;
  if (Buffer.byteLength(text) > maxBytes) {
    throw new ProjectOperationError(
      'comments-full',
      'The comments file would grow too large. Remove resolved comments first.',
    );
  }
  const folder = await dataFolder(root, true);
  if (folder === null) throw unavailable();
  const path = join(folder, COMMENTS_FILE);
  // Only a plain file is replaced: a link or a folder in its place is refused.
  const info = await lstat(path).catch((error: unknown) => {
    if (missing(error)) return null;
    throw error;
  });
  if (info !== null && !info.isFile()) throw unavailable();
  const before = await statFolder(folder, { bigint: true });
  // The folder must be a real one at this look too, not a link swapped in since the check above.
  if (before.isSymbolicLink() || !before.isDirectory()) throw unavailable();
  await writeFileAtomic(path, text);
  // `.frisket` must still be the folder the write began in; if it was swapped meanwhile the write
  // may have landed elsewhere, so nothing is claimed and the call is refused.
  const after = await statFolder(folder, { bigint: true }).catch(() => null);
  if (after?.ino !== before.ino || after.dev !== before.dev) throw unavailable();
}

export function createCommentStore(options: CommentStoreOptions = {}): CommentStore {
  const now = options.now ?? clockNow;
  const newId = options.newId ?? randomUUID;
  const maxBytes = options.maxBytes ?? COMMENTS_FILE_MAX_BYTES;
  const maxComments = options.maxComments ?? COMMENTS_MAX;
  const statFolder = options.lstat ?? lstat;
  /** Projects whose leftover temp files were already cleaned by this store. */
  const cleaned = new Set<string>();

  async function load(root: string): Promise<ElementComment[]> {
    if (!cleaned.has(root)) {
      cleaned.add(root);
      await removeStaleTemps(root, now().getTime()).catch(() => undefined);
    }
    return readComments(root, maxBytes);
  }
  /** The tail of each project's queue, so one project's calls run one at a time. */
  const queues = new Map<string, Promise<unknown>>();

  function queued<T>(root: string, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(root) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    queues.set(root, tail);
    void tail.then(() => {
      if (queues.get(root) === tail) queues.delete(root);
    });
    return run;
  }

  /** Reads, changes one comment with `change`, writes; the changed comment comes back. */
  function update(
    root: string,
    commentId: string,
    change: (comment: ElementComment) => ElementComment,
  ): Promise<ElementComment> {
    return queued(root, async () => {
      const comments = await load(root);
      const index = comments.findIndex((comment) => comment.id === commentId);
      const current = comments[index];
      if (current === undefined) throw unknownComment();
      const changed = change(current);
      comments[index] = changed;
      await writeComments(root, comments, maxBytes, statFolder);
      return changed;
    });
  }

  return {
    list: (root) => queued(root, () => load(root)),

    add: (root, element, text) =>
      queued(root, async () => {
        if (!stampIsSafe(element.stamp)) {
          throw new ProjectOperationError('invalid-input', 'The element stamp is not usable.');
        }
        if (!CommentTextSchema.safeParse(text).success) {
          throw new ProjectOperationError(
            'invalid-input',
            commentHasHiddenCharacters(text)
              ? COMMENT_HIDDEN_CHARACTERS_MESSAGE
              : 'The comment text is not usable.',
          );
        }
        const comments = await load(root);
        if (comments.length >= maxComments) {
          throw new ProjectOperationError(
            'comments-full',
            `This project keeps ${String(maxComments)} comments already. Remove resolved comments first.`,
          );
        }
        const comment: ElementComment = {
          id: newId(),
          element,
          text,
          createdAt: now().toISOString(),
          sentAt: null,
          resolvedAt: null,
        };
        await writeComments(root, [...comments, comment], maxBytes, statFolder);
        return comment;
      }),

    resolve: (root, commentId, resolved) =>
      update(root, commentId, (comment) => ({
        ...comment,
        resolvedAt: resolved ? (comment.resolvedAt ?? now().toISOString()) : null,
      })),

    remove: (root, commentId) =>
      queued(root, async () => {
        const comments = await load(root);
        const kept = comments.filter((comment) => comment.id !== commentId);
        if (kept.length === comments.length) throw unknownComment();
        await writeComments(root, kept, maxBytes, statFolder);
      }),

    markSent: (root, commentIds) =>
      queued(root, async () => {
        const comments = await load(root);
        const wanted = new Set(commentIds);
        if (![...wanted].every((id) => comments.some((comment) => comment.id === id))) {
          throw unknownComment();
        }
        const at = now().toISOString();
        const next = comments.map((comment) =>
          wanted.has(comment.id) ? { ...comment, sentAt: at } : comment,
        );
        await writeComments(root, next, maxBytes, statFolder);
        return next.filter((comment) => wanted.has(comment.id));
      }),
  };
}
