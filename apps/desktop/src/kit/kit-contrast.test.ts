import { COLOR_VALUES, contrastRatio, type Theme } from '@frisket/tokens';
import { describe, expect, it } from 'vitest';

import { KIT_PAIRS } from './kit-contrast.ts';

const THEMES: readonly Theme[] = ['light', 'dark'];

function ratio(fg: keyof typeof COLOR_VALUES, bg: keyof typeof COLOR_VALUES, theme: Theme) {
  return contrastRatio(COLOR_VALUES[fg][theme], COLOR_VALUES[bg][theme]);
}

describe('kit contrast (WCAG AA)', () => {
  for (const theme of THEMES) {
    it(`every text pair reaches 4.5:1 and every UI pair 3:1 in ${theme}`, () => {
      const failures = KIT_PAIRS.filter((pair) => {
        const needed = pair.kind === 'text' ? 4.5 : 3;
        return ratio(pair.fg, pair.bg, theme) < needed;
      }).map(
        (pair) =>
          `${pair.fg} on ${pair.bg} (${pair.where}): ${ratio(pair.fg, pair.bg, theme).toFixed(2)}`,
      );
      expect(failures).toEqual([]);
    });
  }

  it('catches a failing pair', () => {
    expect(ratio('line', 'surface', 'light')).toBeLessThan(3);
  });
});
