import {
  TURN_IMAGE_MAX_CHARS,
  TURN_IMAGE_MAX_EDGE,
  type TurnImage,
  pngSize,
} from '@frisket/contracts';

import { imageKind, SNIFF_BYTES } from './image-kind.ts';
import { IMAGE_FILE_MAX_BYTES, notImageNote, tooBigNote, unreadableNote } from './limits.ts';
import { rasterizeImage } from './raster.ts';

/** A picture ready to send: the PNG the wire takes, and a small preview of it. */
export interface Converted {
  readonly name: string;
  readonly thumbnail: string;
  readonly image: TurnImage;
}

/** A file that is not taken; `message` is what the person reads. */
export class AttachRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AttachRefused';
  }
}

/** The shortest longest side a picture is shrunk to before it is given up on. */
const MIN_EDGE = 200;
const SHRINK = 0.75;

const NAME_MAX = 80;

/** What the picture is called in the row: its file name, or a plain name for a pasted one. */
function displayName(file: File): string {
  const name = file.name.trim();
  return (name === '' ? 'Pasted image' : name).slice(0, NAME_MAX);
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

/**
 * Turns a picture file into what a turn carries. The file is told apart by its first bytes (PNG,
 * JPEG, WebP or GIF; SVG and anything else is refused whatever its name or type says), decoded,
 * and drawn again as a PNG at most `TURN_IMAGE_MAX_EDGE` pixels on a side, smaller still until
 * its data fits what a turn takes. The result is checked by the same PNG header test the wire
 * applies. Rejects with `AttachRefused`.
 */
export async function convertImageFile(file: File): Promise<Converted> {
  const name = displayName(file);
  if (file.size > IMAGE_FILE_MAX_BYTES) throw new AttachRefused(tooBigNote(name));
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const kind = imageKind(head);
  if (kind === null) throw new AttachRefused(notImageNote(name));
  const bytes = new Uint8Array(await file.arrayBuffer());
  for (let edge = TURN_IMAGE_MAX_EDGE; edge >= MIN_EDGE; edge = Math.floor(edge * SHRINK)) {
    let drawn;
    try {
      drawn = await rasterizeImage(bytes, kind, edge);
    } catch {
      throw new AttachRefused(unreadableNote(name));
    }
    const data = toBase64(drawn.png);
    const size = pngSize(data);
    if (size === null) throw new AttachRefused(unreadableNote(name));
    if (data.length <= TURN_IMAGE_MAX_CHARS && Math.max(size.width, size.height) <= edge) {
      return { name, thumbnail: drawn.thumbnail, image: { mediaType: 'image/png', data } };
    }
  }
  throw new AttachRefused(`${name} is too detailed to send, even scaled down.`);
}
