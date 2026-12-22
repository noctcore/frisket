/** A whole 1 x 1 PNG, as base64. */
export const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export const pngBytes = (): Uint8Array =>
  Uint8Array.from(atob(PNG_1X1), (char) => char.charCodeAt(0));

export const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));
export const be32 = (n: number): number[] => [
  (n >>> 24) & 255,
  (n >>> 16) & 255,
  (n >>> 8) & 255,
  n & 255,
];
export const le16 = (n: number): number[] => [n & 255, (n >> 8) & 255];
export const le24 = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255];

export const pngHeader = (w: number, h: number) =>
  Uint8Array.from([
    137,
    80,
    78,
    71,
    13,
    10,
    26,
    10,
    0,
    0,
    0,
    13,
    ...ascii('IHDR'),
    ...be32(w),
    ...be32(h),
    8,
    6,
    0,
    0,
    0,
  ]);
/** A GIF header with its first image descriptor (frame size defaults to the screen's). */
export const gifHeader = (w: number, h: number, frame: { w: number; h: number } = { w, h }) =>
  Uint8Array.from([
    ...ascii('GIF89a'),
    ...le16(w),
    ...le16(h),
    0,
    0,
    0,
    ...[0x2c, ...le16(0), ...le16(0), ...le16(frame.w), ...le16(frame.h), 0],
  ]);
/** A GIF with a colour table and the usual extension blocks before its first frame. */
export const gifWithExtensions = (w: number, h: number) =>
  Uint8Array.from([
    ...ascii('GIF89a'),
    ...le16(w),
    ...le16(h),
    0x80,
    0,
    0,
    ...[0, 0, 0, 255, 255, 255],
    ...[0x21, 0xff, 11, ...ascii('NETSCAPE2.0'), 3, 1, 0, 0, 0],
    ...[0x21, 0xfe, 5, ...ascii('hello'), 0],
    ...[0x21, 0xf9, 4, 0, 0, 0, 0, 0],
    ...[0x2c, ...le16(0), ...le16(0), ...le16(w), ...le16(h), 0],
  ]);
export const jpegHeader = (w: number, h: number) =>
  Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    4,
    0,
    0,
    0xff,
    0xdb,
    0,
    3,
    0,
    0xff,
    0xc2,
    0,
    11,
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    1,
    0x22,
    0,
  ]);
export const webpXHeader = (w: number, h: number) =>
  Uint8Array.from([
    ...ascii('RIFF'),
    30,
    0,
    0,
    0,
    ...ascii('WEBP'),
    ...ascii('VP8X'),
    10,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...le24(w - 1),
    ...le24(h - 1),
  ]);
export const webpLHeader = (w: number, h: number) => {
  const bits = (w - 1) | ((h - 1) << 14);
  return Uint8Array.from([
    ...ascii('RIFF'),
    30,
    0,
    0,
    0,
    ...ascii('WEBP'),
    ...ascii('VP8L'),
    5,
    0,
    0,
    0,
    0x2f,
    bits & 255,
    (bits >> 8) & 255,
    (bits >> 16) & 255,
    (bits >>> 24) & 255,
    0,
    0,
    0,
    0,
  ]);
};
export const webpLossyHeader = (w: number, h: number) =>
  Uint8Array.from([
    ...ascii('RIFF'),
    30,
    0,
    0,
    0,
    ...ascii('WEBP'),
    ...ascii('VP8 '),
    10,
    0,
    0,
    0,
    0,
    0,
    0,
    0x9d,
    0x01,
    0x2a,
    ...le16(w),
    ...le16(h),
    0,
    0,
  ]);

/** Whole small pictures of each kind: a real header and a little payload. */
export const SIGNATURES = {
  png: [...pngBytes()],
  jpeg: [...jpegHeader(64, 48)],
  gif: [...gifHeader(1, 1)],
  webp: [...webpLHeader(32, 32)],
} as const;

/** A file with exactly these bytes, whatever name and type it claims. */
export const fileOf = (bytes: readonly number[] | string, name: string, type: string): File =>
  new File([typeof bytes === 'string' ? bytes : Uint8Array.from(bytes)], name, { type });

export const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>';
