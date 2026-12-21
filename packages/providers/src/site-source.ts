import { dirname, relative, resolve } from 'node:path';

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
 * stream suffix never counts, nor does a `node_modules` folder anywhere, because the tooling
 * resolves packages from it. A short name without an extension (`SRC~1`) never counts either;
 * one with an extension (`PACKAG~1.JSO`) is not matched by that test, which is harmless: real
 * paths come back with long names on Windows, and a short name never equals an allowed name. On Windows names are compared the way it reads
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

/**
 * The at-rules a stylesheet in the site's source may hold without asking. None of them makes the
 * CSS toolchain load a module; `@import` and `@reference` are also judged by their target. Every
 * other at-rule asks, `@plugin`, `@config` and `@source` included, and so does one this list does
 * not know.
 */
const PLAIN_AT_RULES: ReadonlySet<string> = new Set([
  'theme',
  'layer',
  'media',
  'supports',
  'keyframes',
  'font-face',
  'utility',
  'variant',
  'custom-variant',
  'apply',
  'container',
  'property',
  'charset',
  'namespace',
  'page',
  'tailwind',
  'import',
  'reference',
]);

/** Tailwind's own stylesheets, the only package an import may name. */
const TAILWIND_STYLES = /^tailwindcss(?:\/[a-z0-9-]+\.css)?$/;

/**
 * True when an `@import` or `@reference` in the stylesheet at `from` may load `target`: Tailwind's
 * own stylesheets, or a relative path ending in `.css` that stays in the site's source. Anything
 * else asks: another package, an absolute path or URL, a query or hash, a file of another kind
 * (Tailwind reads any file it imports as CSS, so a text file could hold a plugin).
 */
export function importIsPlain(target: string, from: string, root: string): boolean {
  if (TAILWIND_STYLES.test(target)) return true;
  if (!/^\.\.?\//.test(target) || !target.endsWith('.css') || /[?#\\]/.test(target)) return false;
  return isSiteSourcePath(resolve(dirname(from), target), root);
}

/** Where the string opened at `start` closes; -1 when it does not close on its line. */
function stringEnd(text: string, start: number): number {
  const quote = text.charAt(start);
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === '\\') index += 1;
    else if (char === quote) return index;
    else if (char === '\n' || char === '\r') return -1;
  }
  return -1;
}

const NAME_CHAR = /[A-Za-z0-9_-]/;

/**
 * The string an `@import` or `@reference` names, read from just after its name; null when it is
 * not a plain quoted string after spaces (a `url()`, a comment or anything else asks).
 */
function importTarget(text: string, from: number): string | null {
  let index = from;
  while (text.charAt(index) === ' ' || text.charAt(index) === '\t') index += 1;
  const quote = text.charAt(index);
  if (quote !== '"' && quote !== "'") return null;
  const end = stringEnd(text, index);
  if (end === -1) return null;
  const target = text.slice(index + 1, end);
  return target.includes('\\') ? null : target;
}

/**
 * True when stylesheet text loads no code on the host, judged on the text as the CSS toolchain
 * reads it: comments are skipped (one that does not close asks), strings are skipped (one that
 * does not close on its line asks), and every at-rule must be on the plain list, its name written
 * without escapes or comments. An `@import` or `@reference` must name a target `importAllowed`
 * accepts.
 */
export function stylesheetIsPlain(
  text: string,
  importAllowed: (target: string) => boolean,
): boolean {
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === '/' && text.charAt(index + 1) === '*') {
      const end = text.indexOf('*/', index + 2);
      if (end === -1) return false;
      index = end + 2;
    } else if (char === '"' || char === "'") {
      const end = stringEnd(text, index);
      if (end === -1) return false;
      index = end + 1;
    } else if (char === '\\') {
      // An escaped character outside a string (`.md\:flex`, `.\@lg`) is part of a name.
      index += 2;
    } else if (char === '@') {
      if (text.slice(index + 1, index + 3).includes('\\')) return false;
      let end = index + 1;
      while (end < text.length && NAME_CHAR.test(text.charAt(end))) end += 1;
      // A name cut by an escape or a comment could read as another at-rule once joined.
      if (text.charAt(end) === '\\' || text.startsWith('/*', end)) return false;
      const name = text.slice(index + 1, end).toLowerCase();
      if (!PLAIN_AT_RULES.has(name)) return false;
      if (name === 'import' || name === 'reference') {
        const target = importTarget(text, end);
        if (target === null || !importAllowed(target)) return false;
      }
      index = end;
    } else {
      index += 1;
    }
  }
  return true;
}

/** A `style` attribute's opening: the quote its value starts with is the last character. */
const STYLE_ATTRIBUTE = /\bstyle\s*=\s*["']/gi;

/**
 * True when a page's styles load no code on the host: the text of every `<style>` block, and of
 * every `style` attribute holding an `@`, passes {@link stylesheetIsPlain}. A block or attribute
 * that does not close asks.
 */
export function pageStylesArePlain(
  html: string,
  importAllowed: (target: string) => boolean,
): boolean {
  const lower = html.toLowerCase();
  for (let open = lower.indexOf('<style'); open !== -1; open = lower.indexOf('<style', open + 1)) {
    const body = lower.indexOf('>', open);
    const close = body === -1 ? -1 : lower.indexOf('</style', body);
    if (close === -1) return false;
    if (!stylesheetIsPlain(html.slice(body + 1, close), importAllowed)) return false;
    open = close;
  }
  for (const match of html.matchAll(STYLE_ATTRIBUTE)) {
    const start = match.index + match[0].length;
    const end = html.indexOf(match[0].charAt(match[0].length - 1), start);
    if (end === -1) return false;
    const value = html.slice(start, end);
    if (value.includes('@') && !stylesheetIsPlain(value, importAllowed)) return false;
  }
  return true;
}

/**
 * True when the text a styled file in the site's source would hold (see {@link STYLED_FILE})
 * loads no code on the host. `file` is its real path, `root` the project's real folder.
 */
export function styledTextIsPlain(file: string, text: string, root: string): boolean {
  const importAllowed = (target: string): boolean => importIsPlain(target, file, root);
  return /\.html?$/i.test(file)
    ? pageStylesArePlain(text, importAllowed)
    : stylesheetIsPlain(text, importAllowed);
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
