import type { TokenKind } from './highlight.ts';

/**
 * The diff's syntax tints, light and dark, as `#rrggbb`. styles/components.css carries the same
 * values as `--syntax-*` properties, and a test keeps the two equal and checks each one against
 * every background a diff line can have. Comments use ink-3 and plain text ink, from the tokens.
 */
export const SYNTAX_COLORS = {
  keyword: { light: '#1f4f9e', dark: '#9cbcff' },
  string: { light: '#0b6a58', dark: '#6fd3bb' },
  number: { light: '#8a4a00', dark: '#f0b566' },
  tag: { light: '#1f4f9e', dark: '#9cbcff' },
} as const satisfies Partial<Record<TokenKind, { readonly light: string; readonly dark: string }>>;
