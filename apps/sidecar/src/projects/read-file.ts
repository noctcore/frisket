import { constants } from 'node:fs';
import { lstat, open, realpath as nativeRealpath } from 'node:fs/promises';
import { join } from 'node:path';

import { PROJECT_FILE_MAX_BYTES, ProjectFilePathSchema } from '@frisket/contracts';

import { readBoundedBytes } from '../fs/bounded-read.ts';
import { ProjectOperationError } from './errors.ts';
import { isSameOrInside, isSamePath, type PathRules, pathRulesFor } from './path-safety.ts';

export interface ReadProjectFileDeps {
  readonly rules?: PathRules;
  /** The native `fs.promises.realpath` unless a test swaps one in. */
  readonly realpath?: (path: string) => Promise<string>;
  readonly maxBytes?: number;
}

const unavailable = (message: string): ProjectOperationError =>
  new ProjectOperationError('file-unavailable', message);

const NO_FOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW;

/**
 * Read one text file of a project, read only, for the Code view. The path is relative to the
 * project root and checked by the contract's schema again here. Both the root and the file are
 * resolved with the native realpath and the file must land inside the root, so a link inside the
 * project cannot point the read outside it. The open does not follow a link where the platform
 * can (`O_NOFOLLOW`); Windows has none, so the opened handle must still be the file the name
 * points at. A file with more than one hard link is refused (it may be a file outside the
 * project), and so is one over the cap or one that is not UTF-8 text. Messages never carry a
 * path: the UI knows which file it asked for.
 */
export async function readProjectFile(
  root: string,
  relative: string,
  deps: ReadProjectFileDeps = {},
): Promise<string> {
  if (!ProjectFilePathSchema.safeParse(relative).success) {
    throw new ProjectOperationError('invalid-input', 'This is not a file path inside the project.');
  }
  const rules = deps.rules ?? pathRulesFor(process.platform);
  const realpath = deps.realpath ?? nativeRealpath;
  const maxBytes = deps.maxBytes ?? PROJECT_FILE_MAX_BYTES;

  const rootReal = await realpath(root).catch(() => {
    throw new ProjectOperationError('folder-missing', 'The project folder is gone or was moved.');
  });
  const real = await realpath(join(rootReal, ...relative.split('/'))).catch(() => {
    throw unavailable('The file does not exist.');
  });
  if (!isSameOrInside(rules, real, rootReal) || isSamePath(rules, real, rootReal)) {
    throw unavailable('The file is outside the project.');
  }

  const handle = await open(real, constants.O_RDONLY | (NO_FOLLOW ?? 0)).catch(() => {
    throw unavailable('The file could not be opened.');
  });
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile()) throw unavailable('This is not a file.');
    if (info.nlink > 1n) throw unavailable('The file has more than one link, so it is not shown.');
    if (NO_FOLLOW === undefined) {
      const named = await lstat(real, { bigint: true });
      if (!named.isFile() || named.ino !== info.ino || named.dev !== info.dev) {
        throw unavailable('The file changed while it was opened.');
      }
    }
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
