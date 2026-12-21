import { lstat, readFile, realpath as nativeRealpath } from 'node:fs/promises';
import { join } from 'node:path';

import { findTemplate, templateSourceRoot } from '@frisket/templates';

import { writeFileAtomic } from '../fs/atomic-write.ts';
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

/**
 * Replace the project's `app/frisket/overlay.ts` with the bundled one, and nothing else. Both the
 * root and each folder on the way are resolved with the native realpath and must be real folders
 * inside the root (a link on the way is refused, not followed); the file must exist and be a
 * plain file with one link, not a link itself. The new text is written next to it and renamed over
 * it, so a reader sees the old file or the new one. After the check the path is resolved again, so
 * a folder swapped for a link in between is refused. Messages never carry a path.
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

  const check = async (): Promise<string> => {
    let current = rootReal;
    for (const [at, segment] of OVERLAY_SEGMENTS.entries()) {
      const next = join(current, segment);
      const info = await lstat(next, { bigint: true }).catch(() => {
        throw refused('The project has no selection script to update.');
      });
      const last = at === OVERLAY_SEGMENTS.length - 1;
      if (info.isSymbolicLink())
        throw refused('The selection script is a link, so it is not updated.');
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
      current = real;
    }
    return current;
  };

  const target = await check();
  const text = await deps.bundledOverlay();
  // The check again right before the write: the target must still be the file it was.
  if ((await check()) !== target)
    throw refused('The selection script changed while it was updated.');
  await writeFileAtomic(target, text).catch(() => {
    throw refused('The selection script could not be written.');
  });
}
