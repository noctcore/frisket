import { describe, expect, it } from 'vitest';

import css from '../styles/components.css?raw';

const forced = css.slice(css.indexOf('@media (forced-colors: active)'));

function rule(selector: string): string {
  const start = forced.indexOf(selector);
  if (start === -1) return '';
  return forced.slice(start, forced.indexOf('}', start));
}

describe('forced colors', () => {
  it('shows selection on rail items, chips, tabs and segments with a border and fill, not a ring', () => {
    for (const selector of [
      ".rail-item[aria-current='page']",
      '.chip[data-selected]',
      ".tab[aria-selected='true']",
      ".segment[aria-checked='true']",
    ]) {
      const body = rule(selector);
      expect(body, selector).toContain('border-color: Highlight');
      expect(body, selector).toContain('background: Highlight');
    }
  });

  it('gives the labels inside a selected item HighlightText, not their own colour class', () => {
    for (const selector of [
      ".rail-item[aria-current='page'] *",
      ".rail-item[aria-current='true'] *",
      ".tab[aria-current='page'] *",
      ".segment[aria-checked='true'] *",
      '.chip[data-selected] *',
    ]) {
      expect(rule(selector), selector).toContain('color: inherit');
    }
  });

  it('draws keyboard focus as a thicker outline outside the selection border', () => {
    const body = rule('.focus-ring:focus-visible');
    expect(body).toContain('outline: 3px solid CanvasText');
    expect(body).toContain('outline-offset: 2px');
  });
});
