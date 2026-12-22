import type { ImageKind } from './image-kind.ts';

/** The pixel size a picture's own header declares. */
export interface PixelSize {
  readonly width: number;
  readonly height: number;
}

/** No side of a picture may be longer than this, whatever its area. */
export const IMAGE_MAX_SIDE = 16_384;
/** No picture may have more pixels than this (40 megapixels): it is decoded in full. */
export const IMAGE_MAX_PIXELS = 40_000_000;

const u16be = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u16le = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number): number => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32be = (b: Uint8Array, at: number): number =>
  (b[at] ?? 0) * 2 ** 24 + ((b[at + 1] ?? 0) << 16) + ((b[at + 2] ?? 0) << 8) + (b[at + 3] ?? 0);
const u32le = (b: Uint8Array, at: number): number => u16le(b, at) + u16le(b, at + 2) * 2 ** 16;
const tag = (b: Uint8Array, at: number): string => String.fromCharCode(...b.subarray(at, at + 4));

function pngSizeOf(bytes: Uint8Array): PixelSize | null {
  if (bytes.length < 24 || tag(bytes, 12) !== 'IHDR') return null;
  return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
}

/** Skips the sub-blocks of an extension, from `at`; the position after them, or null if cut. */
function skipSubBlocks(bytes: Uint8Array, start: number): number | null {
  let at = start;
  while (at < bytes.length) {
    const length = bytes[at] ?? 0;
    at += 1 + length;
    if (length === 0) return at;
  }
  return null;
}

/**
 * The canvas a GIF decoder allocates: the logical screen, grown to the first frame when that
 * frame reaches past it (a 1x1 screen can hold a frame of 65535 px a side). The walk steps over
 * the colour table and the extension blocks to the first image descriptor and is bounded by the
 * file: no descriptor, or a file that ends first, gives nothing.
 */
function gifSizeOf(bytes: Uint8Array): PixelSize | null {
  if (bytes.length < 13) return null;
  const screen = { width: u16le(bytes, 6), height: u16le(bytes, 8) };
  const flags = bytes[10] ?? 0;
  let at = 13 + ((flags & 0x80) === 0 ? 0 : 3 * 2 ** ((flags & 7) + 1));
  while (at < bytes.length) {
    const block = bytes[at];
    if (block === 0x2c) {
      if (at + 10 > bytes.length) return null;
      return {
        width: Math.max(screen.width, u16le(bytes, at + 1) + u16le(bytes, at + 5)),
        height: Math.max(screen.height, u16le(bytes, at + 3) + u16le(bytes, at + 7)),
      };
    }
    if (block !== 0x21) return null;
    const next = skipSubBlocks(bytes, at + 2);
    if (next === null) return null;
    at = next;
  }
  return null;
}

/** Frame headers that carry a size: every start of frame except the table markers. */
const isStartOfFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

function jpegSizeOf(bytes: Uint8Array): PixelSize | null {
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // Markers with no length: padding, restarts, start of image.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      at += 2;
      continue;
    }
    if (isStartOfFrame(marker)) {
      if (at + 9 > bytes.length) return null;
      return { width: u16be(bytes, at + 7), height: u16be(bytes, at + 5) };
    }
    at += 2 + u16be(bytes, at + 2);
  }
  return null;
}

function webpSizeOf(bytes: Uint8Array): PixelSize | null {
  if (bytes.length < 25) return null;
  const chunk = tag(bytes, 12);
  if (chunk === 'VP8X') {
    if (bytes.length < 30) return null;
    return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return null;
    const bits = u32le(bytes, 21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ') {
    if (bytes.length < 30) return null;
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
  }
  return null;
}

/**
 * The size a picture's header declares, read before anything decodes it (a small file can declare
 * a canvas of gigabytes). Null when the header is cut short or does not hold a size.
 */
export function declaredSize(bytes: Uint8Array, kind: ImageKind): PixelSize | null {
  const size = {
    png: pngSizeOf,
    gif: gifSizeOf,
    jpeg: jpegSizeOf,
    webp: webpSizeOf,
  }[kind](bytes);
  return size !== null && size.width > 0 && size.height > 0 ? size : null;
}

/** True when a picture of this size is within the side and pixel budget. */
export const withinBudget = ({ width, height }: PixelSize): boolean =>
  width <= IMAGE_MAX_SIDE && height <= IMAGE_MAX_SIDE && width * height <= IMAGE_MAX_PIXELS;
