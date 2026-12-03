/** Token names and values; tokens.css carries the same values and a test keeps them equal. */
/** Light and dark value of every colour token, as `#rrggbb`. */
export const COLOR_VALUES = {
  bg: { light: '#eceef1', dark: '#0e1114' },
  dot: { light: '#cfd4da', dark: '#272d34' },
  surface: { light: '#fafbfc', dark: '#161a1f' },
  'surface-2': { light: '#f2f4f6', dark: '#1d2228' },
  'surface-3': { light: '#e6e9ed', dark: '#262c33' },
  ink: { light: '#14181d', dark: '#e9edf1' },
  'ink-2': { light: '#3f4751', dark: '#b6bec8' },
  'ink-3': { light: '#5b6470', dark: '#909aa5' },
  line: { light: '#dde1e6', dark: '#2a3038' },
  'line-2': { light: '#c9cfd6', dark: '#37404a' },
  ctl: { light: '#7a838e', dark: '#69737f' },
  accent: { light: '#a3166e', dark: '#ec84c2' },
  'accent-ink': { light: '#fafbfc', dark: '#1f0a16' },
  'accent-soft': { light: '#f7e6f0', dark: '#33182b' },
  pass: { light: '#1b7343', dark: '#53c98a' },
  'pass-soft': { light: '#e3f2e9', dark: '#14301f' },
  warn: { light: '#8a5300', dark: '#e6b04e' },
  'warn-soft': { light: '#f8eedc', dark: '#33270f' },
  fail: { light: '#c4262e', dark: '#ff8079' },
  'fail-soft': { light: '#fcebec', dark: '#3a1a1c' },
} as const satisfies Record<string, { readonly light: string; readonly dark: string }>;

export type ColorToken = keyof typeof COLOR_VALUES;
export type Theme = 'light' | 'dark';

export const COLOR_TOKENS = Object.keys(COLOR_VALUES) as readonly ColorToken[];

export const SPACE_TOKENS = [1, 2, 3, 4, 5, 6, 8, 10, 16] as const;
export const RADIUS_TOKENS = ['ctl', 'node-sm', 'node', 'panel', 'pill'] as const;
/** The type scale: 12, 13, 15 and 20 px. `mono` is the 13 px floor for muted and mono text. */
export const TEXT_TOKENS = ['xs', 'sm', 'md', 'lg', 'mono'] as const;
export const TEXT_SIZES = { xs: 12, sm: 13, md: 15, lg: 20, mono: 13 } as const;

/** Press feedback and the shared easing; tokens.css carries the same values. */
export const MOTION = {
  easeOut: 'cubic-bezier(0.23, 1, 0.32, 1)',
  durationPress: 160,
  durationFast: 120,
  durationBase: 200,
  pressScale: 0.97,
} as const;

/** `var(--name)` for a colour token. */
export function colorVar(token: ColorToken): string {
  return `var(--${token})`;
}

/** The hex value of a colour token in one theme. */
export function colorValue(token: ColorToken, theme: Theme): string {
  return COLOR_VALUES[token][theme];
}
