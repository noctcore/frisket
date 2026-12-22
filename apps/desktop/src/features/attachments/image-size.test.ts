import { describe, expect, it } from 'vitest';

import {
  gifHeader as gif,
  gifWithExtensions,
  jpegHeader as jpeg,
  pngHeader as png,
  webpLHeader as webpL,
  webpLossyHeader as webpLossy,
  webpXHeader as webpX,
} from './fixtures.ts';
import { declaredSize, IMAGE_MAX_PIXELS, IMAGE_MAX_SIDE, withinBudget } from './image-size.ts';

describe('declaredSize', () => {
  it('reads the size each format declares in its header', () => {
    expect([
      declaredSize(png(640, 480), 'png'),
      declaredSize(gif(300, 200), 'gif'),
      declaredSize(jpeg(1200, 800), 'jpeg'),
      declaredSize(webpX(2000, 1000), 'webp'),
      declaredSize(webpL(321, 123), 'webp'),
      declaredSize(webpLossy(50, 60), 'webp'),
    ]).toEqual([
      { width: 640, height: 480 },
      { width: 300, height: 200 },
      { width: 1200, height: 800 },
      { width: 2000, height: 1000 },
      { width: 321, height: 123 },
      { width: 50, height: 60 },
    ]);
  });

  it('reads a huge declared size without allocating anything', () => {
    expect(declaredSize(png(30000, 30000), 'png')).toEqual({ width: 30000, height: 30000 });
    expect(declaredSize(gif(65535, 65535), 'gif')).toEqual({ width: 65535, height: 65535 });
  });

  it('gives nothing for a header that is cut short or empty of size', () => {
    const cut = [
      declaredSize(png(1, 1).subarray(0, 20), 'png'),
      declaredSize(gif(1, 1).subarray(0, 8), 'gif'),
      declaredSize(gif(1, 1).subarray(0, 20), 'gif'),
      declaredSize(gifWithExtensions(5, 5).subarray(0, 40), 'gif'),
      declaredSize(Uint8Array.from([...gif(1, 1).subarray(0, 13), 0x3b]), 'gif'),
      declaredSize(jpeg(10, 10).subarray(0, 18), 'jpeg'),
      declaredSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0]), 'jpeg'),
      declaredSize(webpX(10, 10).subarray(0, 28), 'webp'),
      declaredSize(webpL(10, 10).subarray(0, 24), 'webp'),
      declaredSize(png(0, 5), 'png'),
    ];
    expect(cut).toEqual([null, null, null, null, null, null, null, null, null, null]);
  });
});

describe('declaredSize of a GIF', () => {
  it('counts a first frame that reaches past the logical screen', () => {
    const size = declaredSize(gif(1, 1, { w: 65535, h: 65535 }), 'gif');
    expect(size).toEqual({ width: 65535, height: 65535 });
    expect(withinBudget(size ?? { width: 0, height: 0 })).toBe(false);
  });

  it('counts the frame offset, and gives nothing for a block it does not know', () => {
    const shifted = gif(10, 10, { w: 10, h: 10 });
    shifted.set([0x00, 0x40, 0x00, 0x20], 14);
    expect(declaredSize(shifted, 'gif')).toEqual({ width: 16394, height: 8202 });
    const plain = gif(10, 10);
    const unknown = Uint8Array.from([...plain.subarray(0, 13), 0x99, 0, 0, ...plain.subarray(13)]);
    expect(declaredSize(unknown, 'gif')).toBeNull();
  });

  it('walks past the colour table and the usual extension blocks', () => {
    expect(declaredSize(gifWithExtensions(320, 200), 'gif')).toEqual({ width: 320, height: 200 });
  });
});

describe('withinBudget', () => {
  it('limits both the side and the area', () => {
    expect([
      withinBudget({ width: 4000, height: 3000 }),
      withinBudget({ width: IMAGE_MAX_SIDE, height: 2000 }),
      withinBudget({ width: IMAGE_MAX_SIDE + 1, height: 10 }),
      withinBudget({ width: 8000, height: 8000 }),
      withinBudget({ width: Math.floor(IMAGE_MAX_PIXELS / 4000), height: 4000 }),
    ]).toEqual([true, true, false, false, true]);
  });
});
