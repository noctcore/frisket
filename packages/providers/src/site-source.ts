import { relative, resolve } from 'node:path';

import { isInsideFolder, SHORT_NAME, windowsName } from './project-paths.ts';

/** One replacement of an edit tool, in the order the tool applies them. */
export interface TextEdit {
  readonly before: string;
  readonly after: string;
  /** Replace every match, not only the first. */
  readonly all: boolean;
}

/**
 * True when `path` (absolute, or relative to `root`) is part of the site's own source, the only
 * files an edit may change without asking: anything below `app/src/` or `app/public/`, and
 * `app/index.html`. The browser runs that code; the dev server and the tooling run everything
 * else (config, lockfiles, `package.json`, `node_modules`, `app/frisket/`), so those ask.
 *
 * Judge the real path, with links resolved, against the project's real folder. A name with a
 * stream suffix or an 8.3 short name never counts, nor does a `node_modules` folder anywhere,
 * because the tooling resolves packages from it. On Windows names are compared the way it reads
 * them (no case, no trailing dots or spaces); elsewhere exactly.
 */
export function isSiteSourcePath(path: string, root: string): boolean {
  if (!isInsideFolder(root, path)) return false;
  const segments = relative(resolve(root), resolve(root, path))
    .split(/[\\/]/)
    .filter((segment) => segment !== '');
  if (segments.some((segment) => segment.includes(':') || SHORT_NAME.test(segment))) return false;
  const names = process.platform === 'win32' ? segments.map(windowsName) : segments;
  if (names.includes('node_modules') || names[0] !== 'app') return false;
  if (names.length === 2) return names[1] === 'index.html';
  return names.length > 2 && (names[1] === 'src' || names[1] === 'public');
}

/** Files the dev server reads as CSS: a stylesheet, or a page with `<style>` blocks. */
export const STYLED_FILE = /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus|html?)$/i;

/** A module the host would load: JavaScript or TypeScript, by its extension. */
const CODE_MODULE = /\.(?:[cm]?[jt]s|[jt]sx)(?![a-z0-9])/;

/** At-rules whose target the CSS toolchain loads. */
const LOADING_RULES = ['@import', '@source', '@reference'];

/**
 * True when stylesheet text could make the CSS toolchain load and run code on the host: any
 * `@plugin` or `@config` (Tailwind loads a JavaScript module for each), an `@import`,
 * `@source` or `@reference` naming a JavaScript or TypeScript file, or an escape right after
 * `@`, which could spell an at-rule another way.
 */
export function stylesRunCode(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower.includes('@plugin') || lower.includes('@config') || lower.includes('@\\')) return true;
  return lower.split(/[;{}\n]/).some((statement) => {
    const trimmed = statement.trim();
    return LOADING_RULES.some((rule) => trimmed.startsWith(rule)) && CODE_MODULE.test(trimmed);
  });
}

/**
 * The text after applying `edits` in order, as the edit tools do: the first match of each, or
 * every match when it says so. Null when a replacement finds nothing to replace (the tool would
 * refuse it, and the result cannot be known).
 */
export function applyEdits(text: string, edits: readonly TextEdit[]): string | null {
  let current = text;
  for (const edit of edits) {
    if (edit.before === '') return null;
    const at = current.indexOf(edit.before);
    if (at === -1) return null;
    current = edit.all
      ? current.split(edit.before).join(edit.after)
      : current.slice(0, at) + edit.after + current.slice(at + edit.before.length);
  }
  return current;
}
