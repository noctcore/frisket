import { describe, expect, it } from 'vitest';

import { PNG_DATA_URL_PREFIX, pngDataUrlData, pngSize } from './png.ts';
import {
  PROOF_CROP_MAX_CHARS,
  PROOF_CROP_MAX_EDGE,
  PROOF_MESSAGE_MAX_DETAIL_TEXT,
  PROOF_MESSAGE_MAX_FAILURE,
  PROOF_MESSAGE_MAX_HTML,
  PROOF_THUMBNAIL_MAX_CHARS,
  PROOF_THUMBNAIL_MAX_EDGE,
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
  it('reads the select mode as a strict boolean', () => {
    const ok = [
      { frisket: 1, type: 'mode', select: true },
      { frisket: 1, type: 'mode', select: false },
      { frisket: 1, type: 'mode' },
      { frisket: 1, type: 'mode', select: 'yes' },
      { frisket: 1, type: 'mode', select: true, extra: 1 },
    ].map((value) => ProofShellMessageSchema.safeParse(value).success);
    expect(ok).toEqual([true, true, false, false, false]);
  });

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

/** The start of a PNG file of this size, as base64: the signature and the IHDR header. */
function pngBase64(width: number, height: number, padding = 0): string {
  const word = (value: number) => [
    value >>> 24,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ];
  return Buffer.from([
    ...[137, 80, 78, 71, 13, 10, 26, 10],
    ...[0, 0, 0, 13, 73, 72, 68, 82],
    ...word(width),
    ...word(height),
    ...[8, 6, 0, 0, 0, 0, 0, 0, 0],
    ...Array.from({ length: padding }, () => 0),
  ]).toString('base64');
}
const dataUrl = (base64: string) => `${PNG_DATA_URL_PREFIX}${base64}`;

describe('pngSize', () => {
  it('reads the size from the header and refuses anything that is not a PNG', () => {
    expect(pngSize(pngBase64(320, 48))).toEqual({ width: 320, height: 48 });
    expect(pngSize(pngBase64(70_000, 1))).toEqual({ width: 70_000, height: 1 });
    const gif = Buffer.from(`GIF89a${'x'.repeat(30)}`).toString('base64');
    const refused = [
      gif,
      pngBase64(0, 10),
      pngBase64(10, 0),
      pngBase64(10, 10).slice(0, 28),
      `${pngBase64(10, 10)}!`,
      'x'.repeat(31),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64'),
    ];
    expect(refused.map(pngSize)).toEqual(refused.map(() => null));
    expect(pngDataUrlData(dataUrl('abcd'))).toBe('abcd');
    expect(pngDataUrlData('data:image/svg+xml;base64,abcd')).toBeNull();
  });
});

describe('capture messages', () => {
  const crop = {
    png: dataUrl(pngBase64(264, 96)),
    width: 264,
    height: 96,
    thumbnail: dataUrl(pngBase64(120, 44)),
  };
  const captured = {
    frisket: 1,
    type: 'captured',
    id: 'capture-1',
    stamp: select.stamp,
    index: 0,
    element: { text: 'Hi', textCut: false, html: '<a>Hi</a>', htmlCut: false, styles: [] },
    crop,
    cropFailure: null,
  };

  it('reads a capture request and its answer, with or without a crop or an element', () => {
    expect(
      ProofShellMessageSchema.safeParse({
        frisket: 1,
        type: 'capture',
        id: 'capture-1',
        stamp: select.stamp,
        index: 0,
      }).success,
    ).toBe(true);
    expect(parses(captured)).toBe(true);
    expect(parses({ ...captured, crop: null, cropFailure: 'The element has no size.' })).toBe(true);
    expect(parses({ ...captured, element: null, crop: null, cropFailure: null })).toBe(true);
  });

  it('refuses a crop that is not a PNG, is too big, or lies about its size', () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
    const refused = [
      { ...crop, png: svg },
      {
        ...crop,
        png: `data:image/png;base64,${Buffer.from('not a png at all, just text!!').toString('base64')}`,
      },
      {
        ...crop,
        png: dataUrl(pngBase64(PROOF_CROP_MAX_EDGE + 1, 96)),
        width: PROOF_CROP_MAX_EDGE + 1,
      },
      { ...crop, width: 263 },
      { ...crop, png: dataUrl(pngBase64(264, 96, PROOF_CROP_MAX_CHARS)) },
      { ...crop, thumbnail: dataUrl(pngBase64(PROOF_THUMBNAIL_MAX_EDGE + 1, 10)) },
      { ...crop, thumbnail: dataUrl(pngBase64(10, 10, PROOF_THUMBNAIL_MAX_CHARS)) },
      { ...crop, extra: true },
    ];
    expect(refused.map((value) => parses({ ...captured, crop: value }))).toEqual(
      refused.map(() => false),
    );
    // At the caps exactly, the crop is accepted.
    const edge = { ...crop, png: dataUrl(pngBase64(PROOF_CROP_MAX_EDGE, PROOF_CROP_MAX_EDGE)) };
    expect(
      parses({
        ...captured,
        crop: { ...edge, width: PROOF_CROP_MAX_EDGE, height: PROOF_CROP_MAX_EDGE },
      }),
    ).toBe(true);
  });

  it('refuses oversize detail, a bad id and a long failure', () => {
    const element = captured.element;
    const refused = [
      { ...captured, id: 'has space' },
      { ...captured, id: 'x'.repeat(65) },
      { ...captured, element: { ...element, text: 'x'.repeat(PROOF_MESSAGE_MAX_DETAIL_TEXT + 1) } },
      { ...captured, element: { ...element, html: 'x'.repeat(PROOF_MESSAGE_MAX_HTML + 1) } },
      { ...captured, cropFailure: 'x'.repeat(PROOF_MESSAGE_MAX_FAILURE + 1) },
    ];
    expect(refused.map(parses)).toEqual(refused.map(() => false));
  });
});
