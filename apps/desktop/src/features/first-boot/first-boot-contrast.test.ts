import { COLOR_VALUES, contrastRatio, type Theme } from '@frisket/tokens';
import { describe, expect, it } from 'vitest';

type Token = keyof typeof COLOR_VALUES;

/** Every text colour first boot puts on a background, with where it appears. */
const TEXT_PAIRS: readonly (readonly [Token, Token, string])[] = [
  ['ink', 'bg', 'heading on the dot table'],
  ['ink-2', 'bg', 'intro on the dot table'],
  ['ink', 'surface', 'card text'],
  ['ink-2', 'surface', 'card description, fact labels, summary'],
  ['ink', 'surface-2', 'command'],
  ['ink-2', 'surface-3', 'Checking and Login not confirmed pills'],
  ['pass', 'pass-soft', 'Ready pill'],
  ['warn', 'warn-soft', 'Update needed and Not signed in pills'],
  ['fail', 'fail-soft', 'Not installed pill'],
  ['accent-ink', 'accent', 'primary action'],
];

describe('first boot contrast (WCAG AA, 4.5:1 for text)', () => {
  for (const theme of ['light', 'dark'] as const satisfies readonly Theme[]) {
    it(`every text pair passes in ${theme}`, () => {
      const failures = TEXT_PAIRS.filter(
        ([fg, bg]) => contrastRatio(COLOR_VALUES[fg][theme], COLOR_VALUES[bg][theme]) < 4.5,
      ).map(([fg, bg, where]) => `${fg} on ${bg} (${where})`);
      expect(failures).toEqual([]);
    });
  }
});
