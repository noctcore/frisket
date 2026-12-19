import { describe, expect, it } from 'vitest';

import {
  PROOF_MESSAGE_MAX_STYLES,
  PROOF_MESSAGE_MAX_TEXT,
  ProofFrameMessageSchema,
  ProofShellMessageSchema,
} from './proof-messages.ts';

const select = {
  frisket: 1,
  type: 'select',
  stamp: 'src/sections/Hero.tsx:42:7',
  index: 0,
  tag: 'a',
  component: null,
  rect: { x: 120, y: 380, width: 120, height: 40 },
  text: 'Open an account',
  styles: [{ name: 'font-size', value: '14px' }],
};

const parses = (value: unknown) => ProofFrameMessageSchema.safeParse(value).success;

describe('ProofFrameMessageSchema', () => {
  it('reads a select, a rect (also a missing one) and a clear', () => {
    expect(parses(select)).toBe(true);
    expect(
      parses({
        frisket: 1,
        type: 'rect',
        stamp: select.stamp,
        index: 2,
        rect: select.rect,
        text: 'Hi',
      }),
    ).toBe(true);
    expect(
      parses({ frisket: 1, type: 'rect', stamp: select.stamp, index: 0, rect: null, text: '' }),
    ).toBe(true);
    expect(parses({ frisket: 1, type: 'clear' })).toBe(true);
  });

  it('refuses another version, an unknown type, extra keys and wrong types', () => {
    const refused = [
      { ...select, frisket: 2 },
      { ...select, type: 'navigate' },
      { ...select, url: 'https://example.com' },
      { ...select, index: -1 },
      { ...select, index: 1.5 },
      { ...select, rect: { ...select.rect, width: -1 } },
      { ...select, rect: { ...select.rect, x: Number.POSITIVE_INFINITY } },
      { ...select, rect: { ...select.rect, y: Number.NaN } },
      { ...select, tag: 'DIV' },
      { ...select, component: 'lowercase' },
      { ...select, styles: [{ name: 'Font', value: '1px' }] },
      'select',
      null,
      [],
    ].filter(parses);
    expect(refused).toEqual([]);
  });

  it('refuses oversize text, stamps, style lists and style values instead of cutting them', () => {
    const refused = [
      { ...select, text: 'x'.repeat(PROOF_MESSAGE_MAX_TEXT + 1) },
      { ...select, stamp: `${'a/'.repeat(300)}x.tsx:1:1` },
      {
        ...select,
        styles: Array.from({ length: PROOF_MESSAGE_MAX_STYLES + 1 }, () => select.styles[0]),
      },
      { ...select, styles: [{ name: 'color', value: 'x'.repeat(201) }] },
    ].filter(parses);
    expect(refused).toEqual([]);
  });
});

describe('ProofShellMessageSchema', () => {
  it('reads hello, show (a null stamp clears) and a bounded view scale', () => {
    const ok = [
      { frisket: 1, type: 'hello' },
      { frisket: 1, type: 'show', stamp: 'src/App.tsx:1:1', index: 0 },
      { frisket: 1, type: 'show', stamp: null, index: 0 },
      { frisket: 1, type: 'view', scale: 0.31 },
      { frisket: 1, type: 'view', scale: 0 },
      { frisket: 1, type: 'view', scale: 100 },
    ].map((value) => ProofShellMessageSchema.safeParse(value).success);
    expect(ok).toEqual([true, true, true, true, false, false]);
  });
});
