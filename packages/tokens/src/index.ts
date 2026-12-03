/**
 * The token names defined in tokens.css, for code that needs to reference a token by name (a
 * Figma export, a contrast check). The CSS file is the source of the values.
 */
export const COLOR_TOKENS = [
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
  'fail',
  'fail-soft',
] as const;

export type ColorToken = (typeof COLOR_TOKENS)[number];

export const SPACE_TOKENS = [1, 2, 3, 4, 5, 6, 8, 10, 16] as const;
export const RADIUS_TOKENS = ['ctl', 'node', 'panel', 'pill'] as const;
export const TEXT_TOKENS = ['xs', 'sm', 'md', 'lg'] as const;

/** `var(--name)` for a colour token. */
export function colorVar(token: ColorToken): string {
  return `var(--${token})`;
}
