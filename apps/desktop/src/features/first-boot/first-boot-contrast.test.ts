import { COLOR_VALUES, contrastRatio, type Theme } from '@frisket/tokens';
import { describe, expect, it } from 'vitest';

import cliCard from './CliCard.tsx?raw';
import commandLine from './CommandLine.tsx?raw';
import firstBoot from './FirstBoot.tsx?raw';
import nextStep from './NextStep.tsx?raw';

type Token = keyof typeof COLOR_VALUES;

/**
 * Every text colour first boot puts on a background, with where it appears. The second test
 * keeps this list honest: each colour token the first boot sources use as `text-*` or `bg-*`
 * must appear here. The status pills' colours come from StatusPill in the component base, so
 * their pairs are listed by hand.
 */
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

/** The first boot components as text. A new component in this folder joins this list. */
const SOURCES: readonly string[] = [cliCard, commandLine, firstBoot, nextStep];

/** The colour tokens the sources use with `prefix-`, such as `text-ink-2` or `bg-surface`. */
function tokensUsed(prefix: 'text' | 'bg'): Set<string> {
  const used = new Set<string>();
  const pattern = new RegExp(`\\b${prefix}-([a-z0-9-]+)`, 'g');
  for (const source of SOURCES) {
    for (const match of source.matchAll(pattern)) {
      const token = match[1];
      if (token !== undefined && token in COLOR_VALUES) used.add(token);
    }
  }
  return used;
}

describe('first boot contrast (WCAG AA, 4.5:1 for text)', () => {
  it('covers every text and background colour the first boot sources use', () => {
    const listedText = new Set<string>(TEXT_PAIRS.map(([fg]) => fg));
    const listedBg = new Set<string>(TEXT_PAIRS.map(([, bg]) => bg));
    expect(Object.keys(SOURCES).length).toBeGreaterThan(3);
    expect([...tokensUsed('text')].filter((token) => !listedText.has(token))).toEqual([]);
    expect([...tokensUsed('bg')].filter((token) => !listedBg.has(token))).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const satisfies readonly Theme[]) {
    it(`every text pair passes in ${theme}`, () => {
      const failures = TEXT_PAIRS.filter(
        ([fg, bg]) => contrastRatio(COLOR_VALUES[fg][theme], COLOR_VALUES[bg][theme]) < 4.5,
      ).map(([fg, bg, where]) => `${fg} on ${bg} (${where})`);
      expect(failures).toEqual([]);
    });
  }
});
