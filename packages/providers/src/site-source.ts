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

/** Files the dev server reads as CSS: a stylesheet, or a page that may hold or link styles. */
export const STYLED_FILE = /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus|html?)$/i;

/** Stylesheets: the only files an import or a stylesheet link may lead to, once links are followed. */
export const STYLESHEET_FILE = /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus)$/i;

/**
 * `@plugin` or `@config`, also with escapes or spaces after the `@`. Comments in between are
 * caught by testing the text with its comments removed as well.
 */
const LOADS_MODULE = /@[\s\\]*(?:plugin|config)/i;

/**
 * A URL that makes the dev server compile any file as a stylesheet: Tailwind's `&lang.css` and
 * `?index=N.css`, or a stylesheet extension in any part of a query. A part stops at the next `?`
 * or `&`, so the scan stays linear on hostile text.
 */
const STYLESHEET_URL =
  /lang\.css|index=\d*\.css|[?&][^\s'"`?&]*\.(?:css|pcss|postcss|scss|sass|less|styl|stylus|sss)(?![a-z0-9])/i;

/**
 * An at-word cut by a comment or an escape (`@plu/**\/gin`, `@/**\/plugin`, `@p\lugin`): the
 * CSS toolchain joins it, so it could read as `@plugin` while no text check sees the name whole.
 * The two classes share no character, so the match cannot backtrack.
 */
const CUT_AT_WORD = /@[\s\\]*[a-z-]*(?:\\|\/\*)/i;

/** Where a bad string (one not closed on its line) ends: the CSS tokenizer resumes at the line break. */
function lineEnd(text: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === '\n' || char === '\r') return index;
  }
  return text.length;
}

/** Space, tab, line feed, carriage return or form feed (`NaN` past the end is none of them). */
function isSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

/**
 * Where an unquoted `url(...)` that starts at `index` ends (just after its `)`), null when none
 * starts there (a quoted one is read as a string), and -1 when it does not close or holds `/*`
 * (the CSS toolchain and a comment scan read it differently, so it asks).
 */
function urlEnd(text: string, index: number): number | null {
  if (text.slice(index, index + 4).toLowerCase() !== 'url(') return null;
  let start = index + 4;
  while (isSpace(text.charCodeAt(start))) start += 1;
  if (text.charAt(start) === '"' || text.charAt(start) === "'") return null;
  const end = text.indexOf(')', start);
  return end === -1 || text.slice(start, end).includes('/*') ? -1 : end + 1;
}

/**
 * The text with its CSS comments removed, read the way the toolchain reads it: a quoted string and
 * an unquoted `url(...)` hide a `/*` from it. Null when a comment does not close or an unquoted
 * `url(` holds `/*` or does not close (the edit asks). One pass over the text, so hostile input
 * stays linear.
 */
export function withoutComments(text: string): string | null {
  const kept: string[] = [];
  let from = 0;
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char === '/' && text.charAt(index + 1) === '*') {
      const end = text.indexOf('*/', index + 2);
      if (end === -1) return null;
      kept.push(text.slice(from, index));
      from = index = end + 2;
    } else if (char === '"' || char === "'") {
      const end = stringEnd(text, index);
      index = end === -1 ? lineEnd(text, index) : end + 1;
    } else if (char === '\\') {
      index += 2;
    } else if (char === 'u' || char === 'U') {
      const end = urlEnd(text, index);
      if (end === -1) return null;
      index = end ?? index + 1;
    } else {
      index += 1;
    }
  }
  kept.push(text.slice(from));
  return kept.join('');
}

/**
 * True when the text an edit leaves in any file of the site's source, whatever its kind, names no
 * module for Tailwind to load and asks for no file as a stylesheet. The dev server compiles a file
 * of any kind as CSS when a URL asks for it so (`notes.md?x&lang.css`), so a Markdown file holding
 * `@plugin` and a script importing it that way would run code in Node. The language is not parsed:
 * text that only looks like either asks too. An at-word cut by a comment asks whatever follows it
 * (see {@link CUT_AT_WORD}), and so does a comment that does not close.
 */
export function sourceTextIsPlain(text: string): boolean {
  const bare = withoutComments(text);
  if (bare === null || CUT_AT_WORD.test(text)) return false;
  return ![text, bare].some((each) => LOADS_MODULE.test(each) || STYLESHEET_URL.test(each));
}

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
  'starting-style',
  'scope',
  'counter-style',
  'font-feature-values',
  'swash',
  'annotation',
  'ornaments',
  'stylistic',
  'styleset',
  'character-variant',
  'view-transition',
  'font-palette-values',
  'position-try',
]);

/** Tailwind's own stylesheets, the only package an import may name. */
const TAILWIND_STYLES = /^tailwindcss(?:\/[a-z0-9-]+\.css)?$/;

/**
 * The file a relative `.css` path names from the styled file at `from`, when it stays in the site's
 * source; null otherwise (an absolute path or URL, a query or hash, a file of another kind:
 * Tailwind reads any file it imports as CSS, so a text file could hold a plugin). The caller still
 * follows the file through links.
 */
export function localStylesheet(target: string, from: string, root: string): string | null {
  if (!/^\.\.?\//.test(target) || !target.endsWith('.css') || /[?#\\&]/.test(target)) return null;
  const path = resolve(dirname(from), target);
  return isSiteSourcePath(path, root) ? path : null;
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
    } else if (char === 'u' || char === 'U') {
      const end = urlEnd(text, index);
      if (end === -1) return false;
      index = end ?? index + 1;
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

/** A `style` attribute's name and `=`; its value follows. */
const STYLE_ATTRIBUTE = /\bstyle\s*=\s*/gi;

/** A `<link>` tag written plainly: names, and quoted values without `<` or `>`. */
const PLAIN_LINK = /^<link(?:\s+[a-z][a-z0-9-]*(?:\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))?)*\s*\/?>/i;
const LINK_ATTRIBUTE = /([a-z][a-z0-9-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/gi;

/** The value of the attribute that starts at `start`: quoted, or up to a space or `>`. */
function attributeValue(html: string, start: number): string | null {
  const quote = html.charAt(start);
  if (quote === '"' || quote === "'") {
    const end = html.indexOf(quote, start + 1);
    return end === -1 ? null : html.slice(start + 1, end);
  }
  const rest = html.slice(start);
  return rest.slice(0, rest.search(/[\s>]|$/));
}

/** True when a plain `<link>` tag loads a stylesheet only from a file `hrefAllowed` accepts. */
function linkIsPlain(tag: string, hrefAllowed: (href: string) => boolean): boolean {
  const attributes = [...tag.slice('<link'.length).matchAll(LINK_ATTRIBUTE)].map((match) => ({
    name: (match[1] ?? '').toLowerCase(),
    value: match[2] ?? match[3] ?? '',
  }));
  // The parser decodes character references in values: one could spell `stylesheet`.
  if (attributes.some(({ value }) => value.includes('&'))) return false;
  const styles = attributes.some(
    ({ name, value }) => (name === 'rel' || name === 'as') && value.toLowerCase().includes('style'),
  );
  if (!styles) return true;
  const hrefs = attributes.filter(({ name }) => name === 'href');
  return hrefs.length === 1 && hrefAllowed(hrefs[0]?.value ?? '');
}

/**
 * True when a page loads no code through its styles, judged on the text without parsing it. Site
 * styles belong in stylesheets, so the page asks when it has a `<base>`, any `<style>` (inside `<svg>`,
 * `<math>`, `<template>` or anywhere else), a `style` attribute whose value holds `@`, `&` or a
 * backslash, or a `<link>` that is not written plainly. A plain link that loads a stylesheet
 * (`rel` or `as` naming a style) must have one `href` that `hrefAllowed` accepts.
 */
export function pageIsPlain(html: string, hrefAllowed: (href: string) => boolean): boolean {
  const lower = html.toLowerCase();
  // `<base>` moves where every link in the page resolves.
  if (lower.includes('<style') || lower.includes('<base')) return false;
  for (const match of html.matchAll(STYLE_ATTRIBUTE)) {
    const value = attributeValue(html, match.index + match[0].length);
    if (value === null || /[@&\\]/.test(value)) return false;
  }
  for (let at = lower.indexOf('<link'); at !== -1; at = lower.indexOf('<link', at + 1)) {
    const tag = PLAIN_LINK.exec(html.slice(at))?.[0];
    if (tag === undefined || !linkIsPlain(tag, hrefAllowed)) return false;
  }
  return true;
}

/**
 * What a styled file in the site's source (see {@link STYLED_FILE}) would load once it holds
 * `text`: the local stylesheets it imports or links, which the caller must follow through links
 * (each real file must be a stylesheet in the site's source). Null when the text could load code
 * or cannot be read plainly, so the edit asks. `file` is its real path, `root` the project's real
 * folder.
 */
export function styledFileLoads(
  file: string,
  text: string,
  root: string,
): readonly string[] | null {
  const files: string[] = [];
  const local = (target: string): boolean => {
    const path = localStylesheet(target, file, root);
    if (path !== null) files.push(path);
    return path !== null;
  };
  const plain = /\.html?$/i.test(file)
    ? pageIsPlain(text, local)
    : stylesheetIsPlain(text, (target) => TAILWIND_STYLES.test(target) || local(target));
  return plain ? files : null;
}

/** True when the text a styled file would hold loads no code, its imports taken as written. */
export function styledTextIsPlain(file: string, text: string, root: string): boolean {
  return styledFileLoads(file, text, root) !== null;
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
