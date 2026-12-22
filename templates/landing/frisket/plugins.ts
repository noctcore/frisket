import MagicString from 'magic-string';
import { normalizePath, parseSync, type PluginOption } from 'vite';

/**
 * The build hooks Frisket adds to this app. Frisket owns this file: it is where the source
 * location stamps for click to select are added, so components never carry them by hand, and
 * where the selection overlay joins the page on the dev server.
 */
export function frisketPlugins(): PluginOption[] {
  return [cssGuard(), sourceStamps(), selectionOverlay()];
}

/** The module the dev server adds to the page: `frisket/overlay.ts`, served from the app root. */
export const OVERLAY_MODULE = '/frisket/overlay.ts';

/**
 * The environment value that names the browser dev shell's origins, space separated, for a studio
 * that runs outside the desktop app's own origins (the browser dev shell, `pnpm tauri dev`). The
 * sidecar passes it on; a packaged desktop app never sets it.
 */
export const STUDIO_ORIGIN_ENV = 'FRISKET_STUDIO_ORIGIN';

type Values = Readonly<Record<string, string | undefined>>;

/** The dev server's environment (the config runs in Node; the app's own types know no `process`). */
function processValues(): Values {
  return (globalThis as { process?: { env: Values } }).process?.env ?? {};
}

/** The desktop app's own origins: macOS and Linux (`tauri://localhost`) and Windows. */
export const APP_ORIGINS: readonly string[] = [
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
];

/** The dev shells always run on the loopback address. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * One exact loopback origin (`http://127.0.0.1:<port>` or `http://localhost:<port>`), as `URL`
 * writes it: no other host or scheme, path, credentials or trailing slash.
 */
function exactOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && url.origin === value && LOOPBACK_HOSTS.has(url.hostname)
      ? value
      : null;
  } catch {
    return null;
  }
}

/**
 * The origins that may frame this app and talk to its overlay: the desktop app's own, plus each
 * exact loopback origin named in `FRISKET_STUDIO_ORIGIN`. Anything else in that value is dropped; with no
 * value there is no extra origin.
 */
export function studioOrigins(values: Values): string[] {
  const named = (values[STUDIO_ORIGIN_ENV] ?? '')
    .split(/\s+/)
    .map((value) => exactOrigin(value))
    .filter((value) => value !== null);
  return [...new Set([...APP_ORIGINS, ...named])];
}

/** The policy that lets only the studio origins frame the dev server's pages. */
export function frameAncestors(origins: readonly string[]): string {
  return `frame-ancestors ${origins.join(' ')}`;
}

/**
 * Adds the selection overlay (`frisket/overlay.ts`) to the page the dev server serves, and sends
 * `Content-Security-Policy: frame-ancestors <studio origins>` with every dev server response, so
 * no other site can frame the app. Dev server only (`apply: 'serve'`): a production build never
 * loads the overlay. The overlay does nothing outside a frame and talks only to a studio origin.
 */
export function selectionOverlay(values: Values = processValues()): PluginOption {
  const origins = studioOrigins(values);
  const policy = frameAncestors(origins);
  return {
    name: 'frisket:selection-overlay',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((_request, response, next) => {
        response.setHeader('Content-Security-Policy', policy);
        next();
      });
    },
    transformIndexHtml: () => [
      {
        tag: 'script',
        attrs: { type: 'module' },
        children: `import { installOverlay } from ${JSON.stringify(OVERLAY_MODULE)};\ninstallOverlay(window, ${JSON.stringify(origins)});`,
        injectTo: 'body',
      },
    ],
  };
}

/** Files Vite compiles as stylesheets by their name. */
const STYLESHEET_PATH = /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus|sss)$/i;

/** A query that makes Vite or Tailwind compile a module as a stylesheet whatever its file. */
const STYLESHEET_QUERY =
  /\.(?:css|pcss|postcss|scss|sass|less|styl|stylus|sss)(?![a-z0-9])|lang\./i;

/** `@plugin` or `@config`, also with spaces or escapes after the `@`. */
const LOADS_MODULE = /@[\s\\]*(?:plugin|config)(?![\w-])/i;

/**
 * An at-word cut by a comment or an escape (`@plu/**\/gin`, `@/**\/plugin`, `@p\lugin`): Tailwind
 * joins it, so it could read as `@plugin` while no text check sees the name whole. The two classes
 * share no character, so the match cannot backtrack.
 */
const CUT_AT_WORD = /@[\s\\]*[a-z-]*(?:\\|\/\*)/i;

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

/** Where a bad string (one not closed on its line) ends: the tokenizer resumes at the line break. */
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
 * The stylesheet with its comments removed, read as Tailwind reads it: a quoted string and an
 * unquoted `url(...)` hide a `/*` from it. Null when a comment does not close or an unquoted
 * `url(` holds `/*` or does not close. One pass, so hostile input stays linear.
 */
function withoutComments(text: string): string | null {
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

/** True when the stylesheet names a module for Tailwind to load, or cannot be read plainly. */
function loadsModule(code: string): boolean {
  const bare = withoutComments(code);
  return (
    bare === null || CUT_AT_WORD.test(code) || LOADS_MODULE.test(code) || LOADS_MODULE.test(bare)
  );
}

/**
 * Why the dev server refuses to compile module `id` holding `code`, or null when it may. A
 * stylesheet that names a module for Tailwind to load (`@plugin`, `@config`) would run that code
 * in Node, outside the browser, so it is refused whatever wrote it; so is a file of another kind
 * asked for as a stylesheet (`notes.md?x&lang.css`), which Tailwind would compile all the same.
 * Vite's own proxies for a page's inline styles stay allowed, and are checked like stylesheets.
 */
export function stylesheetRefusal(id: string, code: string): string | null {
  const at = id.indexOf('?');
  const path = at === -1 ? id : id.slice(0, at);
  const query = at === -1 ? '' : id.slice(at + 1);
  const pageProxy = /\.html?$/i.test(path) && /(?:^|&)html-proxy(?:&|$)/.test(query);
  const styled = STYLESHEET_PATH.test(path) || STYLESHEET_QUERY.test(query);
  if (!styled) return null;
  if (!STYLESHEET_PATH.test(path) && !pageProxy) {
    return `Frisket refused ${id}: only stylesheet files are compiled as CSS.`;
  }
  if (loadsModule(code)) {
    return `Frisket refused ${id}: @plugin and @config load code in Node, so the dev server does not compile them.`;
  }
  return null;
}

/**
 * Refuses, before any other plugin sees it, a stylesheet that would make Tailwind load a module
 * in Node, and any other file asked for as a stylesheet (see {@link stylesheetRefusal}).
 */
export function cssGuard(): PluginOption {
  return {
    name: 'frisket:css-guard',
    enforce: 'pre',
    transform(code, id) {
      const refusal = stylesheetRefusal(id, code);
      if (refusal !== null) this.error(refusal);
    },
  };
}

/**
 * Stamps every host element (`<div>`, `<button>`) written in this app's JSX with
 * `data-src="<path>:<line>:<column>"`, the path relative to the app folder with forward slashes and
 * line and column counted from 1. The outermost host element a component returns also gets
 * `data-component="<Name>"`. Dev server only: a production build carries no stamps.
 */
export function sourceStamps(): PluginOption {
  let root = '';
  return {
    name: 'frisket:source-stamps',
    apply: 'serve',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    transform(code, id) {
      return transformModule(code, id, root, (message) => this.warn(message));
    },
  };
}

/**
 * A path in the form the stamp comparison uses: no query, forward slashes, and a lower case drive
 * letter, because on Windows the root and a module id can differ in slash direction and drive case.
 */
function comparablePath(path: string): string {
  let file = path.split('?', 1)[0] ?? path;
  if (/^[a-zA-Z]:[\\/]/.test(file)) {
    file = `${file.charAt(0).toLowerCase()}${file.slice(1).replaceAll('\\', '/')}`;
  }
  return normalizePath(file);
}

/**
 * The module id relative to the app root with forward slashes, or null for a module that is not
 * the app's own JSX (another extension, a dependency, a file outside the app folder).
 */
export function appRelativePath(id: string, root: string): string | null {
  const file = comparablePath(id);
  const base = `${comparablePath(root).replace(/\/$/, '')}/`;
  if (!/\.[jt]sx$/.test(file) || file.includes('/node_modules/') || !file.startsWith(base)) {
    return null;
  }
  return file.slice(base.length);
}

type Parse = typeof parseSync;

/**
 * The transform hook: stamps one module of the app, or returns null to leave it as it is. A module
 * the stamping cannot handle is served unstamped with a warning, never broken.
 */
export function transformModule(
  code: string,
  id: string,
  root: string,
  warn: (message: string) => void,
  parse: Parse = parseSync,
): { code: string; map: ReturnType<MagicString['generateMap']> } | null {
  const path = appRelativePath(id, root);
  if (path === null) return null;
  try {
    const stamped = stampSource(code, id, path, parse);
    if (stamped === null) return null;
    return {
      code: stamped.toString(),
      map: stamped.generateMap({ hires: 'boundary', source: id }),
    };
  } catch (error) {
    warn(
      `source stamps skipped for ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

type Node = { type: string; start: number; end: number; [key: string]: unknown };

const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;
const HOST_NAME = /^[a-z]/;

/** Expressions that hand their value through, so JSX inside them is still what the function returns. */
const PASS_THROUGH = new Set([
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'JSXExpressionContainer',
]);

/**
 * Adds the stamps to one module, or returns null when it has no host element to stamp. The stamp
 * goes right after the tag name, before the written attributes, so a later spread that carries
 * `data-src` or `data-component` (even set to undefined) replaces it; the element then falls back
 * to its nearest stamped ancestor.
 */
export function stampSource(
  code: string,
  filename: string,
  path: string,
  parse: Parse = parseSync,
): MagicString | null {
  const parsed = parse(filename, code);
  if (parsed.errors.length > 0) return null;
  const lineStarts = [0];
  for (let index = code.indexOf('\n'); index !== -1; index = code.indexOf('\n', index + 1)) {
    lineStarts.push(index + 1);
  }
  const position = (offset: number): string => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((lineStarts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return `${String(low + 1)}:${String(offset - (lineStarts[low] ?? 0) + 1)}`;
  };

  const output = new MagicString(code);
  let changed = false;

  /**
   * `component` is the component the walk is inside (null when the nearest function is not one);
   * `returned` is true while the walk is on the value that function returns, where a host element
   * is one of the component's outermost elements.
   */
  const visit = (
    value: unknown,
    component: string | null,
    nameHint: string | null = null,
    returned = false,
  ): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, component, nameHint, returned);
      return;
    }
    if (typeof value !== 'object' || value === null || typeof (value as Node).type !== 'string') {
      return;
    }
    const node = value as Node;
    if (PASS_THROUGH.has(node.type)) {
      visit(node.expression, component, null, returned);
      return;
    }
    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const id = node.id as { name?: string } | null | undefined;
        const name = id?.name ?? nameHint;
        const inner = name !== null && COMPONENT_NAME.test(name) ? name : null;
        visit(node.params, inner);
        const body = node.body as Node;
        visit(body, inner, null, body.type !== 'BlockStatement');
        return;
      }
      case 'ReturnStatement':
        visit(node.argument, component, null, true);
        return;
      case 'ConditionalExpression':
        visit(node.test, component);
        visit([node.consequent, node.alternate], component, null, returned);
        return;
      case 'LogicalExpression':
        visit([node.left, node.right], component, null, returned);
        return;
      case 'JSXFragment':
        visit(node.children, component, null, returned);
        return;
      case 'VariableDeclarator': {
        const id = node.id as { type: string; name?: string };
        visit(node.init, component, id.type === 'Identifier' ? (id.name ?? null) : null);
        return;
      }
      case 'CallExpression':
        // `memo(function ...)` and `forwardRef((props, ref) => ...)` keep the variable's name.
        visit(node.callee, component);
        visit(node.arguments, component, nameHint);
        return;
      case 'JSXElement': {
        const opening = node.openingElement as Node & { name: Node; attributes: Node[] };
        if (opening.name.type === 'JSXIdentifier' && HOST_NAME.test(opening.name.name as string)) {
          const has = (attribute: string) =>
            opening.attributes.some(
              (item) =>
                item.type === 'JSXAttribute' && (item.name as { name?: string }).name === attribute,
            );
          let stamp = '';
          if (!has('data-src')) {
            stamp += ` data-src={${JSON.stringify(`${path}:${position(node.start)}`)}}`;
          }
          if (component !== null && returned && !has('data-component')) {
            stamp += ` data-component={${JSON.stringify(component)}}`;
          }
          if (stamp !== '') {
            output.appendLeft(opening.name.end, stamp);
            changed = true;
          }
        }
        visit(opening.attributes, component);
        visit(node.children, component);
        return;
      }
      default:
        for (const key in node) {
          if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key], component);
        }
    }
  };

  visit(parsed.program, null);
  return changed ? output : null;
}
