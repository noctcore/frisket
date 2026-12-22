/** A whole 1 x 1 PNG, as base64. */
export const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export const pngBytes = (): Uint8Array =>
  Uint8Array.from(atob(PNG_1X1), (char) => char.charCodeAt(0));

const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

/** The first bytes of each kind of picture, with a little payload after them. */
export const SIGNATURES = {
  png: [...pngBytes()],
  jpeg: [0xff, 0xd8, 0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0],
  gif: [...ascii('GIF89a'), 1, 0, 1, 0, 0, 0, 0],
  webp: [...ascii('RIFF'), 12, 0, 0, 0, ...ascii('WEBP'), ...ascii('VP8 ')],
} as const;

/** A file with exactly these bytes, whatever name and type it claims. */
export const fileOf = (bytes: readonly number[] | string, name: string, type: string): File =>
  new File([typeof bytes === 'string' ? bytes : Uint8Array.from(bytes)], name, { type });

export const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>';
