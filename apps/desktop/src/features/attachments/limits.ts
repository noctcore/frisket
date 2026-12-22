import { TURN_IMAGES_MAX, TURN_TEXT_MAX_CHARS } from '@frisket/contracts';

import { IMAGE_MAX_PIXELS, IMAGE_MAX_SIDE } from './image-size.ts';

/** The largest picture file taken in, before it is read and scaled down. */
export const IMAGE_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** The file types the file picker offers; the bytes decide what is really taken. */
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

/**
 * How many more images a turn can take: the turn holds `TURN_IMAGES_MAX` in all, and a
 * selection's crop (`reserved`, 0 or 1) and the pictures already attached share that.
 */
export function imageRoom(attached: number, reserved = 0): number {
  return Math.max(0, TURN_IMAGES_MAX - reserved - attached);
}

const plural = (count: number): string => (count === 1 ? 'image' : 'images');

/** Said when pictures are left out because the turn is full. */
export function tooManyNote(skipped: number, reserved = 0): string {
  const cropNote = reserved > 0 ? ' (the selection crop counts as one)' : '';
  return `A message holds up to ${String(TURN_IMAGES_MAX)} ${plural(TURN_IMAGES_MAX)}${cropNote}, so ${String(skipped)} ${plural(skipped)} ${skipped === 1 ? 'was' : 'were'} left out.`;
}

export const notImageNote = (name: string): string =>
  `${name} is not a PNG, JPEG, WebP or GIF image.`;

export const tooBigNote = (name: string): string =>
  `${name} is larger than ${String(IMAGE_FILE_MAX_BYTES / 1024 / 1024)} MB.`;

export const unreadableNote = (name: string): string => `${name} could not be read as an image.`;

export const tooManyPixelsNote = (name: string, width: number, height: number): string =>
  `${name} is ${String(width)} by ${String(height)} pixels. The limit is ${String(IMAGE_MAX_SIDE)} pixels a side and ${String(IMAGE_MAX_PIXELS / 1_000_000)} megapixels in all.`;

/** The most a message may say: the contract's cap, less room for what Home adds before it. */
export const PROMPT_MAX_CHARS = TURN_TEXT_MAX_CHARS - 500;

/** Said when a message is longer than a turn takes. */
export const tooLongNote = (length: number): string =>
  `This message is ${String(length)} characters long. A message takes up to ${String(PROMPT_MAX_CHARS)}; shorten it to send.`;
