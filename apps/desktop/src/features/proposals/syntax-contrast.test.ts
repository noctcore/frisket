import { COLOR_VALUES, contrastRatio, type Theme } from '@frisket/tokens';
import { describe, expect, it } from 'vitest';

import components from '../../styles/components.css?raw';
import { SYNTAX_COLORS } from './syntax-colors.ts';

/** The backgrounds a diff line sits on: the panel, an added line and a removed line. */
const BACKGROUNDS = ['surface', 'pass-soft', 'fail-soft'] as const;
const THEMES: readonly Theme[] = ['light', 'dark'];

describe('the diff syntax tints', () => {
  it('reach 4.5:1 on every line background in both themes, as do comments and plain text', () => {
    const foregrounds: [string, { light: string; dark: string }][] = [
      ...Object.entries(SYNTAX_COLORS),
      ['comment (ink-3)', COLOR_VALUES['ink-3']],
      ['plain (ink)', COLOR_VALUES.ink],
      ['gutter (ink-3)', COLOR_VALUES['ink-3']],
    ];
    const failing = foregrounds.flatMap(([name, values]) =>
      THEMES.flatMap((theme) =>
        BACKGROUNDS.flatMap((background) => {
          const ratio = contrastRatio(values[theme], COLOR_VALUES[background][theme]);
          return ratio >= 4.5 ? [] : [`${name} on ${background} (${theme}): ${ratio.toFixed(2)}`];
        }),
      ),
    );
    expect(failing).toEqual([]);
  });

  it('are the values styles/components.css loads', () => {
    const mismatched = Object.entries(SYNTAX_COLORS).flatMap(([kind, { light, dark }]) =>
      components.includes(`--syntax-${kind}: light-dark(${light}, ${dark});`) ? [] : [kind],
    );
    expect(mismatched).toEqual([]);
  });
});
