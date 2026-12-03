import { extendTailwindMerge } from 'tailwind-merge';

/**
 * The token names from @frisket/tokens/tailwind.css. Plain tailwind-merge does not know them, so
 * it would read `text-ink-3` as a size and drop it next to `text-sm`. Registered here, each one
 * conflicts only with its own group. Keep these lists in step with the theme keys.
 */
const COLORS = [
  'bg',
  'dot',
  'surface',
  'surface-2',
  'surface-3',
  'ink',
  'ink-2',
  'ink-3',
  'line',
  'line-2',
  'ctl',
  'accent',
  'accent-ink',
  'accent-soft',
  'pass',
  'pass-soft',
  'warn',
  'warn-soft',
  'fail',
  'fail-soft',
  'focus',
];
const TEXT_SIZES = ['xs', 'sm', 'md', 'lg', 'mono'];
const RADII = ['ctl', 'node-sm', 'node', 'panel', 'pill'];
const SHADOWS = ['panel'];

const merge = extendTailwindMerge<'mono'>({
  extend: {
    theme: { color: COLORS, text: TEXT_SIZES, radius: RADII, shadow: SHADOWS },
    // `.mono` (base.css) sets the mono family and the 13 px size in one class, so it conflicts
    // both ways with either group: a later size or family replaces it (add `font-mono` to keep
    // the family), and a later `mono` replaces both.
    classGroups: { mono: ['mono'] },
    conflictingClassGroups: {
      mono: ['font-family', 'font-size'],
      'font-family': ['mono'],
      'font-size': ['mono'],
    },
  },
});

/**
 * Joins class names, skipping false, null and undefined, and resolves Tailwind conflicts so the
 * later class wins: a caller's `className`, passed last, overrides the component's own
 * `px-4` or `text-ink-2` instead of racing it on stylesheet order.
 */
export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  return merge(parts.filter((part) => typeof part === 'string' && part.length > 0).join(' '));
}
