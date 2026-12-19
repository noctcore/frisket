/**
 * Source stamps: the `data-src` attribute the template's dev server adds to every host element,
 * `<path>:<line>:<column>`. The path is relative to the app folder (`PROJECT_LAYOUT.app`) with
 * forward slashes; line and column count from 1, the column in UTF-16 code units. The selection
 * overlay, the inspector and the diff all read stamps through this module, so there is one parser.
 */

import { PROJECT_LAYOUT } from './project.ts';

/** The attribute that carries a stamp. */
export const SOURCE_STAMP_ATTRIBUTE = 'data-src';
/** The attribute on the outermost host element a component returns, holding its name. */
export const SOURCE_COMPONENT_ATTRIBUTE = 'data-component';

export interface SourceStamp {
  /** The file, relative to the app folder, with forward slashes. */
  readonly file: string;
  /** 1 based line. */
  readonly line: number;
  /** 1 based column. */
  readonly column: number;
}

const POSITION = /^[1-9][0-9]{0,8}$/;

/**
 * Reads a stamp. Line and column are the last two colon separated fields, so a colon in the path
 * (a Windows drive, an odd file name) stays in `file`. Returns null for anything malformed.
 */
export function parseSourceStamp(value: string): SourceStamp | null {
  const columnAt = value.lastIndexOf(':');
  if (columnAt <= 0) return null;
  const lineAt = value.lastIndexOf(':', columnAt - 1);
  if (lineAt <= 0) return null;
  const file = value.slice(0, lineAt);
  const line = value.slice(lineAt + 1, columnAt);
  const column = value.slice(columnAt + 1);
  if (!POSITION.test(line) || !POSITION.test(column) || /[\n\r]/.test(file)) return null;
  return { file, line: Number(line), column: Number(column) };
}

/** Writes a stamp; `parseSourceStamp(formatSourceStamp(stamp))` gives the stamp back. */
export function formatSourceStamp(stamp: SourceStamp): string {
  return `${stamp.file}:${String(stamp.line)}:${String(stamp.column)}`;
}

/** Windows device names, which open a device instead of a file even with an extension. */
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/**
 * The stamp's file as path segments from the project root (`app/src/App.tsx`), or null when its
 * text is not a plain relative path. A stamp is untrusted (a page script can set the attribute,
 * and a hand written one is kept), so a leading `/`, an empty, `.` or `..` segment, a segment with
 * `\`, `:` or NUL (a Windows path, a drive, a stream) and a Windows device name (`CON`, `nul.txt`,
 * `COM1. `) are refused.
 *
 * The check is lexical only: it cannot see symlinks, junctions or what a name means on the disk,
 * and the agent writes into `app/`, so `app/src/x` can be a link to the home folder. Every consumer
 * must still resolve the joined path with the repo's native realpath and compare it with the app
 * root's (by identity, as for the project folders) before reading or writing.
 */
export function stampProjectPath(stamp: SourceStamp): string[] | null {
  if (stamp.file.startsWith('/')) return null;
  const segments = stamp.file.split('/');
  const safe = segments.every(
    (segment) =>
      segment !== '' &&
      segment !== '.' &&
      segment !== '..' &&
      !/[\\:\0]/.test(segment) &&
      !WINDOWS_DEVICE.test(segment.replace(/[. ]+$/, '')),
  );
  return safe ? [...PROJECT_LAYOUT.app, ...segments] : null;
}

/** The part of a DOM element the lookup needs, so core stays free of the DOM types. */
export interface StampableElement<T extends StampableElement<T>> {
  getAttribute(name: string): string | null;
  readonly parentElement: T | null;
}

export interface StampedElement<T> {
  readonly element: T;
  readonly stamp: SourceStamp;
  /** The component name when the element is a component's outermost host element. */
  readonly component: string | null;
}

/**
 * The element itself when it carries a valid stamp, otherwise its nearest stamped ancestor. An
 * element a third party component renders has no stamp, so a click on it selects the closest
 * element the app's own code wrote. Returns null when nothing up the tree is stamped.
 */
export function findStampedElement<T extends StampableElement<T>>(
  start: T | null,
): StampedElement<T> | null {
  for (let element = start; element !== null; element = element.parentElement) {
    const value = element.getAttribute(SOURCE_STAMP_ATTRIBUTE);
    const stamp = value === null ? null : parseSourceStamp(value);
    if (stamp !== null) {
      return { element, stamp, component: element.getAttribute(SOURCE_COMPONENT_ATTRIBUTE) };
    }
  }
  return null;
}
