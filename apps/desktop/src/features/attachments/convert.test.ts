import { TURN_IMAGE_MAX_EDGE, TURN_IMAGE_MAX_CHARS, TurnImageSchema } from '@frisket/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AttachRefused, convertImageFile } from './convert.ts';
import { fileOf, pngBytes, SIGNATURES, SVG } from './fixtures.ts';
import { IMAGE_FILE_MAX_BYTES } from './limits.ts';
import { rasterizeImage } from './raster.ts';

vi.mock('./raster.ts', () => ({ rasterizeImage: vi.fn() }));
const rasterize = vi.mocked(rasterizeImage);
const THUMB = 'data:image/png;base64,AAAA';

beforeEach(() => {
  rasterize.mockReset();
  rasterize.mockImplementation(() => Promise.resolve({ png: pngBytes(), thumbnail: THUMB }));
});

describe('convertImageFile', () => {
  it('turns PNG, JPEG, WebP and GIF files into PNG turn images, told apart by their bytes', async () => {
    const kinds = [
      ['a.png', 'png'],
      ['b.jpg', 'jpeg'],
      ['c.webp', 'webp'],
      ['d.gif', 'gif'],
    ] as const;
    const seen: string[] = [];
    const out = [];
    for (const [name, kind] of kinds) {
      // The claimed type is wrong on purpose: only the bytes count.
      out.push(await convertImageFile(fileOf(SIGNATURES[kind], name, 'application/octet-stream')));
      seen.push(String(rasterize.mock.calls.at(-1)?.[1]));
    }
    expect(seen).toEqual(['png', 'jpeg', 'webp', 'gif']);
    expect(out.map((item) => item.name)).toEqual(['a.png', 'b.jpg', 'c.webp', 'd.gif']);
    expect(out.map((item) => TurnImageSchema.safeParse(item.image).success)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(out[0]?.thumbnail).toBe(THUMB);
    expect(rasterize.mock.calls[0]?.[2]).toBe(TURN_IMAGE_MAX_EDGE);
  });

  it('refuses SVG and a fake PNG without decoding them, whatever their name and type say', async () => {
    const refused = await Promise.all(
      [
        fileOf(SVG, 'logo.svg', 'image/svg+xml'),
        fileOf(SVG, 'logo.png', 'image/png'),
        fileOf('this is only text', 'fake.png', 'image/png'),
        fileOf([], 'empty.png', 'image/png'),
      ].map((file) =>
        convertImageFile(file).then(
          () => 'taken',
          (error: unknown) => error,
        ),
      ),
    );
    expect(refused.map((error) => error instanceof AttachRefused)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(refused.map((error) => (error as Error).message)).toEqual([
      'logo.svg is not a PNG, JPEG, WebP or GIF image.',
      'logo.png is not a PNG, JPEG, WebP or GIF image.',
      'fake.png is not a PNG, JPEG, WebP or GIF image.',
      'empty.png is not a PNG, JPEG, WebP or GIF image.',
    ]);
    expect(rasterize).not.toHaveBeenCalled();
  });

  it('refuses a file over the byte cap before reading it, and one that does not decode', async () => {
    const big = fileOf(SIGNATURES.png, 'big.png', 'image/png');
    Object.defineProperty(big, 'size', { value: IMAGE_FILE_MAX_BYTES + 1 });
    await expect(convertImageFile(big)).rejects.toThrow('big.png is larger than 10 MB.');
    rasterize.mockRejectedValueOnce(new Error('decode'));
    await expect(
      convertImageFile(fileOf(SIGNATURES.jpeg, 'broken.jpg', 'image/jpeg')),
    ).rejects.toThrow('broken.jpg could not be read as an image.');
    // A decoder that hands back something that is not a PNG is refused too.
    rasterize.mockResolvedValueOnce({
      png: new TextEncoder().encode('RIFFxxxx'),
      thumbnail: THUMB,
    });
    await expect(convertImageFile(fileOf(SIGNATURES.png, 'odd.png', 'image/png'))).rejects.toThrow(
      'odd.png could not be read as an image.',
    );
  });

  it('scales down again when the PNG is too big for a turn, and gives up when it cannot fit', async () => {
    const huge = new Uint8Array(Math.ceil((TURN_IMAGE_MAX_CHARS * 3) / 4) + 10);
    huge.set(pngBytes());
    rasterize.mockResolvedValueOnce({ png: huge, thumbnail: THUMB });
    const taken = await convertImageFile(fileOf(SIGNATURES.jpeg, 'photo.jpg', 'image/jpeg'));
    const edges = rasterize.mock.calls.map((call) => call[2]);
    expect(edges).toEqual([1024, 768]);
    expect(taken.image.mediaType).toBe('image/png');

    rasterize.mockReset();
    rasterize.mockResolvedValue({ png: huge, thumbnail: THUMB });
    await expect(
      convertImageFile(fileOf(SIGNATURES.jpeg, 'noise.jpg', 'image/jpeg')),
    ).rejects.toThrow('noise.jpg is too detailed to send, even scaled down.');
  });
});
