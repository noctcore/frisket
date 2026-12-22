import { TURN_IMAGE_MAX_CHARS, TURN_IMAGE_MAX_EDGE, TurnImageSchema } from '@frisket/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AttachRefused, convertImageFile } from './convert.ts';
import { fileOf, gifHeader, pngBytes, pngHeader, SIGNATURES, SVG } from './fixtures.ts';
import { IMAGE_FILE_MAX_BYTES } from './limits.ts';
import { openImage, type Rasterized } from './raster.ts';

vi.mock('./raster.ts', () => ({ openImage: vi.fn() }));
const open = vi.mocked(openImage);
const render = vi.fn<(edge: number) => Promise<Rasterized>>();
const close = vi.fn();
const THUMB = 'data:image/png;base64,AAAA';

beforeEach(() => {
  open.mockReset();
  render.mockReset();
  close.mockReset();
  open.mockImplementation(() => Promise.resolve({ render, close }));
  render.mockImplementation(() => Promise.resolve({ png: pngBytes(), thumbnail: THUMB }));
});

const refusal = (file: File) =>
  convertImageFile(file).then(
    () => 'taken',
    (error: unknown) => (error instanceof AttachRefused ? error.message : 'other'),
  );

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
      seen.push(String(open.mock.calls.at(-1)?.[1]));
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
    expect(render.mock.calls[0]?.[0]).toBe(TURN_IMAGE_MAX_EDGE);
    expect(close).toHaveBeenCalledTimes(4);
  });

  it('refuses SVG and a fake PNG without decoding them, whatever their name and type say', async () => {
    const refused = await Promise.all(
      [
        fileOf(SVG, 'logo.svg', 'image/svg+xml'),
        fileOf(SVG, 'logo.png', 'image/png'),
        fileOf('this is only text', 'fake.png', 'image/png'),
        fileOf([], 'empty.png', 'image/png'),
      ].map(refusal),
    );
    expect(refused).toEqual([
      'logo.svg is not a PNG, JPEG, WebP or GIF image.',
      'logo.png is not a PNG, JPEG, WebP or GIF image.',
      'fake.png is not a PNG, JPEG, WebP or GIF image.',
      'empty.png is not a PNG, JPEG, WebP or GIF image.',
    ]);
    expect(open).not.toHaveBeenCalled();
  });

  it('refuses a picture whose header declares too many pixels before anything decodes it', async () => {
    const refused = await Promise.all([
      refusal(fileOf([...pngHeader(30000, 30000)], 'huge.png', 'image/png')),
      refusal(fileOf([...gifHeader(65535, 65535)], 'screen.gif', 'image/gif')),
      refusal(fileOf([...gifHeader(1, 1, { w: 65535, h: 65535 })], 'frame.gif', 'image/gif')),
      refusal(fileOf([...pngHeader(8000, 8000)], 'area.png', 'image/png')),
      refusal(fileOf([...pngHeader(20000, 10)], 'wide.png', 'image/png')),
    ]);
    expect(refused).toEqual([
      'huge.png is 30000 by 30000 pixels. The limit is 16384 pixels a side and 40 megapixels in all.',
      'screen.gif is 65535 by 65535 pixels. The limit is 16384 pixels a side and 40 megapixels in all.',
      'frame.gif is 65535 by 65535 pixels. The limit is 16384 pixels a side and 40 megapixels in all.',
      'area.png is 8000 by 8000 pixels. The limit is 16384 pixels a side and 40 megapixels in all.',
      'wide.png is 20000 by 10 pixels. The limit is 16384 pixels a side and 40 megapixels in all.',
    ]);
    expect(open).not.toHaveBeenCalled();
  });

  it('refuses a header cut short, a file over the byte cap, and one that does not decode', async () => {
    const cut = fileOf([...pngHeader(10, 10)].slice(0, 18), 'cut.png', 'image/png');
    expect(await refusal(cut)).toBe('cut.png could not be read as an image.');
    const big = fileOf(SIGNATURES.png, 'big.png', 'image/png');
    Object.defineProperty(big, 'size', { value: IMAGE_FILE_MAX_BYTES + 1 });
    await expect(convertImageFile(big)).rejects.toThrow('big.png is larger than 10 MB.');
    open.mockRejectedValueOnce(new Error('decode'));
    expect(await refusal(fileOf(SIGNATURES.jpeg, 'broken.jpg', 'image/jpeg'))).toBe(
      'broken.jpg could not be read as an image.',
    );
    // A renderer that hands back something that is not a PNG is refused too.
    render.mockResolvedValueOnce({ png: new TextEncoder().encode('RIFFxxxx'), thumbnail: THUMB });
    expect(await refusal(fileOf(SIGNATURES.png, 'odd.png', 'image/png'))).toBe(
      'odd.png could not be read as an image.',
    );
    expect(close).toHaveBeenCalled();
  });

  it('decodes once and draws smaller until the PNG fits a turn, and gives up when it cannot', async () => {
    const huge = new Uint8Array(Math.ceil((TURN_IMAGE_MAX_CHARS * 3) / 4) + 10);
    huge.set(pngBytes());
    render.mockResolvedValueOnce({ png: huge, thumbnail: THUMB });
    const taken = await convertImageFile(fileOf(SIGNATURES.jpeg, 'photo.jpg', 'image/jpeg'));
    expect(render.mock.calls.map((call) => call[0])).toEqual([1024, 768]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(taken.image.mediaType).toBe('image/png');

    render.mockReset();
    render.mockResolvedValue({ png: huge, thumbnail: THUMB });
    expect(await refusal(fileOf(SIGNATURES.jpeg, 'noise.jpg', 'image/jpeg'))).toBe(
      'noise.jpg is too detailed to send, even scaled down.',
    );
    expect(open).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('decodes one picture at a time', async () => {
    let active = 0;
    let most = 0;
    open.mockImplementation(async () => {
      active += 1;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return {
        render,
        close: () => {
          active -= 1;
        },
      };
    });
    await Promise.all(
      ['a', 'b', 'c'].map((name) => convertImageFile(fileOf(SIGNATURES.png, `${name}.png`, ''))),
    );
    expect(most).toBe(1);
  });
});
