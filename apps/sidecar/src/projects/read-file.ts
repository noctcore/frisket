import { constants } from 'node:fs';
import { lstat, open as nativeOpen, realpath as nativeRealpath } from 'node:fs/promises';
import { join, win32 } from 'node:path';

import { PROJECT_FILE_MAX_BYTES, ProjectFilePathSchema } from '@frisket/contracts';

import { readBoundedBytes } from '../fs/bounded-read.ts';
import { ProjectOperationError } from './errors.ts';
import { isSameOrInside, isSamePath, type PathRules, pathRulesFor } from './path-safety.ts';

export interface ReadProjectFileDeps {
  readonly rules?: PathRules;
  /** The native `fs.promises.realpath` unless a test swaps one in. */
  readonly realpath?: (path: string) => Promise<string>;
  /** The native `fs.promises.open` unless a test swaps one in. */
  readonly open?: typeof nativeOpen;
  readonly maxBytes?: number;
}

const unavailable = (message: string): ProjectOperationError =>
  new ProjectOperationError('file-unavailable', message);

const NO_FOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW;
const NON_BLOCK = (constants as { O_NONBLOCK?: number }).O_NONBLOCK;

/** A Windows 8.3 short name (`GIT~1`, `FRISKE~1`), which can name a hidden folder without a dot. */
const SHORT_NAME = /~\d/;

/**
 * The resolved file, checked against the project's real root: inside it, not the root itself,
 * and with no hidden segment on the way (`.git`, `.env`, `.frisket`). Checking the resolved path,
 * not only the requested one, covers a link inside the project that points at a hidden file and
 * a Windows short name, since realpath returns the long names.
 */
function checkResolved(rules: PathRules, real: string, rootReal: string): void {
  if (!isSameOrInside(rules, real, rootReal) || isSamePath(rules, real, rootReal)) {
    throw unavailable('The file is outside the project.');
  }
  const segments = rules.path.relative(rootReal, real).split(rules.path.sep);
  if (segments.some((segment) => segment.startsWith('.'))) {
    throw unavailable('Hidden files are not shown.');
  }
}

/**
 * Read one text file of a project, read only, for the Code view. The path is relative to the
 * project root and checked by the contract's schema again here (and, with Windows rules, refused
 * when a segment is a short name). Both the root and the file are resolved with the native
 * realpath; the resolved file must land inside the root with no hidden segment, so a link inside
 * the project can point the read neither outside it nor at `.git`, `.env` or `.frisket`. Only a
 * regular file is read: the open does not wait on a FIFO (`O_NONBLOCK`) and the handle must be a
 * file, and it does not follow a final link where the platform can (`O_NOFOLLOW`). After the open the path is resolved and checked again, and the
 * file it names must be the opened handle (same device and inode, neither zero), so a folder on
 * the way swapped for a link between the check and the open is refused on every platform. A file
 * with more than one hard link (or none reported) is refused (it may be a file outside the project), and so is one
 * over the cap or one that is not UTF-8 text. Messages never carry a path: the UI knows which file
 * it asked for.
 */
export async function readProjectFile(
  root: string,
  relative: string,
  deps: ReadProjectFileDeps = {},
): Promise<string> {
  const rules = deps.rules ?? pathRulesFor(process.platform);
  const segments = relative.split('/');
  if (
    !ProjectFilePathSchema.safeParse(relative).success ||
    (rules.path === win32 && segments.some((segment) => SHORT_NAME.test(segment)))
  ) {
    throw new ProjectOperationError('invalid-input', 'This is not a file path inside the project.');
  }
  const realpath = deps.realpath ?? nativeRealpath;
  const open = deps.open ?? nativeOpen;
  const maxBytes = deps.maxBytes ?? PROJECT_FILE_MAX_BYTES;

  const rootReal = await realpath(root).catch(() => {
    throw new ProjectOperationError('folder-missing', 'The project folder is gone or was moved.');
  });
  const real = await realpath(join(rootReal, ...segments)).catch(() => {
    throw unavailable('The file does not exist.');
  });
  checkResolved(rules, real, rootReal);

  const flags = constants.O_RDONLY | (NO_FOLLOW ?? 0) | (NON_BLOCK ?? 0);
  const handle = await open(real, flags).catch(() => {
    throw unavailable('The file could not be opened.');
  });
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) throw unavailable('This is not a file.');
    // Exactly one link: more may be a file outside the project, and a runtime that reports none
    // has told nothing, so it fails closed like a zero device or inode.
    if (info.nlink !== 1n) {
      throw unavailable('The file does not have exactly one link, so it is not shown.');
    }
    const again = await realpath(real).catch(() => {
      throw unavailable('The file changed while it was opened.');
    });
    checkResolved(rules, again, rootReal);
    const named = await lstat(again, { bigint: true }).catch(() => {
      throw unavailable('The file changed while it was opened.');
    });
    const same =
      named.isFile() &&
      info.ino !== 0n &&
      info.dev !== 0n &&
      named.ino === info.ino &&
      named.dev === info.dev;
    if (!same) throw unavailable('The file changed while it was opened.');
    const bytes = await readBoundedBytes(handle, maxBytes);
    if (bytes === null) throw unavailable('The file is too large to show.');
    if (bytes.includes(0)) throw unavailable('The file is not text.');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw unavailable('The file is not text.');
    }
  } finally {
    await handle.close();
  }
}
