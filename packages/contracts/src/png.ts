/**
 * PNG checks for images that cross the wire: a crop a proof frame took of the selected element,
 * and the same crop on its way to the agent. An image is accepted only as base64 that decodes to
 * a PNG file signature followed by its IHDR header, so a page cannot pass another format (or
 * text) off as the crop, and its pixel size is read from the header, never taken on trust.
 */

/** The prefix of a PNG data URL. */
export const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decodes base64 without padding in it (the PNG header is a whole number of 4-char groups). */
function decodeBase64(value: string): number[] {
  const bytes: number[] = [];
  for (let at = 0; at + 4 <= value.length; at += 4) {
    const group = [0, 1, 2, 3].map((offset) => ALPHABET.indexOf(value.charAt(at + offset)));
    const [a = 0, b = 0, c = 0, d = 0] = group;
    const bits = (a << 18) | (b << 12) | (c << 6) | d;
    bytes.push((bits >> 16) & 255, (bits >> 8) & 255, bits & 255);
  }
  return bytes;
}
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Signature (8), IHDR length (4), type (4), width (4), height (4): 24 bytes, 32 base64 chars. */
const HEADER_CHARS = 32;

/** The pixel size of base64 PNG data, or null when it is not base64 that starts like a PNG. */
export function pngSize(base64: string): { width: number; height: number } | null {
  if (base64.length < HEADER_CHARS || base64.length % 4 !== 0 || !BASE64.test(base64)) return null;
  const bytes = decodeBase64(base64.slice(0, HEADER_CHARS));
  if (SIGNATURE.some((byte, index) => bytes[index] !== byte)) return null;
  if (String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') return null;
  const word = (at: number) =>
    (bytes[at] ?? 0) * 2 ** 24 +
    ((bytes[at + 1] ?? 0) << 16) +
    ((bytes[at + 2] ?? 0) << 8) +
    (bytes[at + 3] ?? 0);
  const width = word(16);
  const height = word(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** The base64 part of a PNG data URL, or null when `value` is not one. */
export function pngDataUrlData(value: string): string | null {
  return value.startsWith(PNG_DATA_URL_PREFIX) ? value.slice(PNG_DATA_URL_PREFIX.length) : null;
}
