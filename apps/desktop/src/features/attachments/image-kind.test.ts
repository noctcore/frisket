import { describe, expect, it } from 'vitest';

import { SIGNATURES } from './fixtures.ts';
import { imageKind } from './image-kind.ts';

describe('imageKind', () => {
  it('names a picture by its first bytes', () => {
    expect({
      png: imageKind(Uint8Array.from(SIGNATURES.png)),
      jpeg: imageKind(Uint8Array.from(SIGNATURES.jpeg)),
      gif: imageKind(Uint8Array.from(SIGNATURES.gif)),
      webp: imageKind(Uint8Array.from(SIGNATURES.webp)),
    }).toEqual({ png: 'png', jpeg: 'jpeg', gif: 'gif', webp: 'webp' });
  });

  it('knows nothing else: SVG, text, an empty file, a RIFF file that is not WebP', () => {
    const texts = [
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'not a png at all',
      '',
      'RIFF....WAVEfmt ',
    ];
    const kinds = texts.map((text) => imageKind(new TextEncoder().encode(text)));
    // A PNG signature cut short is not a PNG either.
    kinds.push(imageKind(Uint8Array.from(SIGNATURES.png.slice(0, 7))));
    expect(kinds).toEqual([null, null, null, null, null]);
  });
});
