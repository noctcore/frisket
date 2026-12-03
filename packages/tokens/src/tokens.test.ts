import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  COLOR_TOKENS,
  COLOR_VALUES,
  colorValue,
  colorVar,
  contrastRatio,
  meetsAa,
  MOTION,
  parseHex,
  RADIUS_TOKENS,
  relativeLuminance,
  SPACE_TOKENS,
  TEXT_SIZES,
  TEXT_TOKENS,
} from './index.ts';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const tailwind = readFileSync(new URL('./tailwind.css', import.meta.url), 'utf8');

function declared(prefix: string): string[] {
  const pattern = new RegExp(`^\\s*--(${prefix}[a-z0-9-]*):`, 'gm');
  return [...css.matchAll(pattern)].map((match) => match[1] ?? '');
}

describe('tokens.css', () => {
  it('carries exactly the light and dark value the index lists for every colour token', () => {
    for (const token of COLOR_TOKENS) {
      const { light, dark } = COLOR_VALUES[token];
      expect(css).toContain(`--${token}: light-dark(${light}, ${dark});`);
    }
    const colourCount = [...css.matchAll(/^\s*--[a-z0-9-]+: light-dark\(#/gm)].length;
    expect(colourCount).toBe(COLOR_TOKENS.length);
  });

  it('declares exactly the spacing, radius and text tokens the index lists', () => {
    expect(declared('space-')).toEqual(SPACE_TOKENS.map((step) => `space-${String(step)}`));
    expect(declared('radius-')).toEqual(RADIUS_TOKENS.map((name) => `radius-${name}`));
    expect(declared('text-')).toEqual(TEXT_TOKENS.map((name) => `text-${name}`));
  });

  it('uses the type scale and the 13 px floor from the design brief', () => {
    for (const name of TEXT_TOKENS) {
      expect(css).toContain(`--text-${name}: ${String(TEXT_SIZES[name])}px;`);
    }
    expect(TEXT_SIZES.mono).toBeGreaterThanOrEqual(13);
  });

  it('carries the press motion from the design brief', () => {
    expect(css).toContain(`--ease-out: ${MOTION.easeOut};`);
    expect(css).toContain(`--duration-press: ${String(MOTION.durationPress)}ms;`);
    expect(css).toContain(`--press-scale: ${String(MOTION.pressScale)};`);
  });

  it('pins the theme on any subtree with data-theme and drops motion when reduced', () => {
    expect(css).toMatch(/\[data-theme='light'\] \{\s*color-scheme: light;/);
    expect(css).toMatch(/\[data-theme='dark'\] \{\s*color-scheme: dark;/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[^}]*--press-scale: 1;/s);
  });

  it('maps every colour token onto a Tailwind colour', () => {
    for (const token of COLOR_TOKENS) {
      expect(tailwind).toContain(`--color-${token}: var(--${token});`);
    }
  });

  it('builds a var() reference and looks up a value', () => {
    expect(colorVar('accent')).toBe('var(--accent)');
    expect(colorValue('accent', 'dark')).toBe('#ec84c2');
  });
});

describe('contrast', () => {
  it('parses #rrggbb and rejects anything else', () => {
    expect(parseHex('#ff8000')).toEqual([255, 128, 0]);
    expect(() => parseHex('#fff')).toThrow();
    expect(() => parseHex('red')).toThrow();
  });

  it('matches the WCAG reference values', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBe(1);
    expect(contrastRatio('#000000', '#ffffff')).toBe(21);
    expect(contrastRatio('#ffffff', '#000000')).toBe(21);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#123456', '#123456')).toBe(1);
  });

  it('applies the AA thresholds for body and large text', () => {
    expect(meetsAa('#767676', '#ffffff')).toBe(true);
    expect(meetsAa('#777777', '#ffffff')).toBe(false);
    expect(meetsAa('#777777', '#ffffff', true)).toBe(true);
    expect(meetsAa('#a0a0a0', '#ffffff', true)).toBe(false);
  });
});
