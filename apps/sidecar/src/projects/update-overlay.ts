import { randomBytes } from 'node:crypto';
import { lstat, open, readFile, realpath as nativeRealpath, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { findTemplate, templateSourceRoot } from '@frisket/templates';

import { retryTransient } from '../fs/atomic-write.ts';
import { ProjectOperationError } from './errors.ts';
import { isSameOrInside, isSamePath, type PathRules, pathRulesFor } from './path-safety.ts';
import type { TemplateSource } from './template-source.ts';

/** Where a project's copy of the selection overlay lives, relative to the project root. */
const OVERLAY_SEGMENTS = ['app', 'frisket', 'overlay.ts'] as const;

export interface UpdateOverlayDeps {
  readonly rules?: PathRules;
  /** The native `fs.promises.realpath` unless a test swaps one in. */
  readonly realpath?: (path: string) => Promise<string>;
  /** Where the bundled overlay is read from; defaults to the bundled landing template. */
  readonly bundledOverlay?: () => Promise<string>;
  /** A test's hook that runs once the temp file is written, before the final check. */
  readonly afterTemp?: () => Promise<void>;
}

const refused = (message: string): ProjectOperationError =>
  new ProjectOperationError('file-unavailable', message);

/** The bundled template's overlay, from the packaged resources folder or the repository. */
export function bundledOverlayReader(source: TemplateSource): () => Promise<string> {
  return async () => {
    const template = findTemplate('landing');
    if (template === null || source.kind === 'invalid') {
      throw refused('The bundled selection script is not available.');
    }
    const root =
      source.kind === 'folder' ? join(source.dir, 'landing') : templateSourceRoot(template);
    try {
      return await readFile(join(root, 'frisket', 'overlay.ts'), 'utf8');
    } catch {
      throw refused('The bundled selection script is not available.');
    }
  };
}

/** The overlay's real path and the identity (device and inode) of each folder that leads to it. */
interface Chain {
  readonly target: string;
  readonly folders: readonly string[];
}

/**
 * Replace the project's `app/frisket/overlay.ts` with the bundled one, and nothing else. Both the
 * root and each folder on the way are resolved with the native realpath and must be real folders
 * inside the root (a link on the way is refused, not followed); the file must exist and be a
 * plain file with one link, not a link itself. The new text goes into a temp file next to it, and
 * before it is renamed over the overlay the whole chain is checked again: the same real path and
 * the same device and inode for the root and every folder (a bigint lstat), so a folder swapped
 * for a link after the first look is refused and the temp file taken back. The chain is checked
 * once more after the rename, and a change then is refused too. A reader sees the old file or the
 * new one. Messages never carry a path.
 */
export async function updateProjectOverlay(
  root: string,
  deps: UpdateOverlayDeps & { readonly bundledOverlay: () => Promise<string> },
): Promise<void> {
  const rules = deps.rules ?? pathRulesFor(process.platform);
  const realpath = deps.realpath ?? nativeRealpath;
  const rootReal = await realpath(root).catch(() => {
    throw new ProjectOperationError('folder-missing', 'The project folder is gone or was moved.');
  });

  const identity = (info: { dev: bigint; ino: bigint }): string => `${info.dev}:${info.ino}`;
  const check = async (): Promise<Chain> => {
    const rootInfo = await lstat(rootReal, { bigint: true }).catch(() => {
      throw new ProjectOperationError('folder-missing', 'The project folder is gone or was moved.');
    });
    const folders = [identity(rootInfo)];
    let current = rootReal;
    for (const [at, segment] of OVERLAY_SEGMENTS.entries()) {
      const next = join(current, segment);
      const info = await lstat(next, { bigint: true }).catch(() => {
        throw refused('The project has no selection script to update.');
      });
      const last = at === OVERLAY_SEGMENTS.length - 1;
      if (info.isSymbolicLink()) {
        throw refused('The selection script is a link, so it is not updated.');
      }
      if (last ? !info.isFile() : !info.isDirectory()) {
        throw refused('The selection script is not a plain file, so it is not updated.');
      }
      if (last && info.nlink !== 1n) {
        throw refused('The selection script has more than one link, so it is not updated.');
      }
      const real = await realpath(next).catch(() => {
        throw refused('The project has no selection script to update.');
      });
      if (!isSameOrInside(rules, real, rootReal) || isSamePath(rules, real, rootReal)) {
        throw refused('The selection script is outside the project.');
      }
      if (!last) folders.push(identity(info));
      current = real;
    }
    return { target: current, folders };
  };
  const unchanged = (before: Chain, after: Chain): boolean =>
    before.target === after.target &&
    before.folders.length === after.folders.length &&
    before.folders.every((id, at) => id === after.folders[at] && !id.endsWith(':0'));
  const changed = (): ProjectOperationError =>
    refused('The selection script changed while it was updated.');

  const before = await check();
  const text = await deps.bundledOverlay();
  // Before anything is created next to the overlay: the folders are still the ones just checked.
  if (!unchanged(before, await check())) throw changed();
  const temp = join(dirname(before.target), `.overlay.${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await open(temp, 'wx').catch(() => {
      throw refused('The selection script could not be written.');
    });
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await deps.afterTemp?.();
    // Right before the rename: the same folders, the same real path.
    if (!unchanged(before, await check())) throw changed();
    await retryTransient(() => rename(temp, before.target)).catch((error: unknown) => {
      if (error instanceof ProjectOperationError) throw error;
      throw refused('The selection script could not be written.');
    });
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  if (!unchanged(before, await check().catch(() => before))) throw changed();
}
