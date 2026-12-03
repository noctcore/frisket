import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { COLOR_TOKENS, colorVar, RADIUS_TOKENS, SPACE_TOKENS, TEXT_TOKENS } from './index.ts';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function declared(prefix: string): string[] {
  const pattern = new RegExp(`^\\s*--(${prefix}[a-z0-9-]*):`, 'gm');
  return [...css.matchAll(pattern)].map((match) => match[1] ?? '');
}

describe('tokens.css', () => {
  it('defines every colour token with a light and a dark value', () => {
    for (const token of COLOR_TOKENS) {
      expect(css).toMatch(new RegExp(`--${token}: light-dark\\(#[0-9a-f]{6}, #[0-9a-f]{6}\\);`));
    }
  });

  it('declares exactly the spacing, radius and text tokens the index lists', () => {
    expect(declared('space-')).toEqual(SPACE_TOKENS.map((step) => `space-${String(step)}`));
    expect(declared('radius-')).toEqual(RADIUS_TOKENS.map((name) => `radius-${name}`));
    expect(declared('text-')).toEqual(TEXT_TOKENS.map((name) => `text-${name}`));
  });

  it('builds a var() reference', () => {
    expect(colorVar('accent')).toBe('var(--accent)');
  });
});
