import MagicString from 'magic-string';
import { normalizePath, parseSync, type PluginOption } from 'vite';

/**
 * The build hooks Frisket adds to this app. Frisket owns this file: it is where the source
 * location stamps for click to select are added, so components never carry them by hand.
 */
export function frisketPlugins(): PluginOption[] {
  return [sourceStamps()];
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
      root = `${normalizePath(config.root).replace(/\/$/, '')}/`;
    },
    transform(code, id) {
      const file = normalizePath(id.split('?', 1)[0] ?? id);
      // Only the app's own JSX: never a dependency, never a file outside the app folder.
      if (!/\.[jt]sx$/.test(file) || file.includes('/node_modules/') || !file.startsWith(root)) {
        return null;
      }
      const stamped = stampSource(code, file, file.slice(root.length));
      if (stamped === null) return null;
      return {
        code: stamped.toString(),
        map: stamped.generateMap({ hires: 'boundary', source: file }),
      };
    },
  };
}

type Node = { type: string; start: number; end: number; [key: string]: unknown };

interface Scope {
  /** The component the walk is inside, or null when the nearest function is not one. */
  readonly component: string | null;
  /** True below a JSX element of the same function, where no element is a component root. */
  readonly insideElement: boolean;
}

const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;
const HOST_NAME = /^[a-z]/;

/** Adds the stamps to one module, or returns null when it has no host element to stamp. */
export function stampSource(code: string, filename: string, path: string): MagicString | null {
  const parsed = parseSync(filename, code);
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

  const visit = (value: unknown, scope: Scope, nameHint: string | null): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, scope, nameHint);
      return;
    }
    if (typeof value !== 'object' || value === null || typeof (value as Node).type !== 'string') {
      return;
    }
    const node = value as Node;
    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const id = node.id as { name?: string } | null | undefined;
        const name = id?.name ?? nameHint;
        const inner = {
          component: name !== null && COMPONENT_NAME.test(name) ? name : null,
          insideElement: false,
        };
        visit(node.params, inner, null);
        visit(node.body, inner, null);
        return;
      }
      case 'VariableDeclarator': {
        const id = node.id as { type: string; name?: string };
        visit(node.init, scope, id.type === 'Identifier' ? (id.name ?? null) : null);
        return;
      }
      case 'CallExpression':
        // `memo(function ...)` and `forwardRef((props, ref) => ...)` keep the variable's name.
        visit(node.callee, scope, null);
        visit(node.arguments, scope, nameHint);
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
          if (scope.component !== null && !scope.insideElement && !has('data-component')) {
            stamp += ` data-component={${JSON.stringify(scope.component)}}`;
          }
          if (stamp !== '') {
            output.appendLeft(opening.name.end, stamp);
            changed = true;
          }
        }
        const inner = { component: scope.component, insideElement: true };
        visit(opening.attributes, inner, null);
        visit(node.children, inner, null);
        return;
      }
      default:
        for (const key in node) {
          if (key !== 'type' && key !== 'start' && key !== 'end') visit(node[key], scope, null);
        }
    }
  };

  visit(parsed.program, { component: null, insideElement: false }, null);
  return changed ? output : null;
}
