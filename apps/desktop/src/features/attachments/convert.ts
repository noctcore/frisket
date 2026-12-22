import {
  TURN_IMAGE_MAX_CHARS,
  TURN_IMAGE_MAX_EDGE,
  type TurnImage,
  pngSize,
} from '@frisket/contracts';

import { imageKind, SNIFF_BYTES } from './image-kind.ts';
import {
  IMAGE_FILE_MAX_BYTES,
  notImageNote,
  tooBigNote,
  tooManyPixelsNote,
  unreadableNote,
} from './limits.ts';
import { declaredSize, withinBudget } from './image-size.ts';
import { openImage, type OpenImage } from './raster.ts';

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

/** One picture is decoded at a time: a decode allocates the whole picture, so they queue. */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

/** Draws the decoded picture smaller until its PNG fits what a turn takes. */
async function fitToTurn(open: OpenImage, name: string): Promise<Omit<Converted, 'name'>> {
  for (let edge = TURN_IMAGE_MAX_EDGE; edge >= MIN_EDGE; edge = Math.floor(edge * SHRINK)) {
    let drawn;
    try {
      drawn = await open.render(edge);
    } catch {
      throw new AttachRefused(unreadableNote(name));
    }
    const data = toBase64(drawn.png);
    const size = pngSize(data);
    if (size === null) throw new AttachRefused(unreadableNote(name));
    if (data.length <= TURN_IMAGE_MAX_CHARS && Math.max(size.width, size.height) <= edge) {
      return { thumbnail: drawn.thumbnail, image: { mediaType: 'image/png', data } };
    }
  }
  throw new AttachRefused(`${name} is too detailed to send, even scaled down.`);
}

/**
 * Turns a picture file into what a turn carries. The file is told apart by its first bytes (PNG,
 * JPEG, WebP or GIF; SVG and anything else is refused whatever its name or type says), its
 * declared size is checked against the side and pixel budget before anything decodes it, then it
 * is decoded once (one picture at a time) and drawn again as a PNG at most
 * `TURN_IMAGE_MAX_EDGE` pixels on a side, smaller still until its data fits what a turn takes.
 * The result is checked by the same PNG header test the wire applies. Rejects with
 * `AttachRefused`.
 */
export async function convertImageFile(file: File): Promise<Converted> {
  const name = displayName(file);
  if (file.size > IMAGE_FILE_MAX_BYTES) throw new AttachRefused(tooBigNote(name));
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const kind = imageKind(head);
  if (kind === null) throw new AttachRefused(notImageNote(name));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const size = declaredSize(bytes, kind);
  if (size === null) throw new AttachRefused(unreadableNote(name));
  if (!withinBudget(size)) {
    throw new AttachRefused(tooManyPixelsNote(name, size.width, size.height));
  }
  return oneAtATime(async () => {
    let open;
    try {
      open = await openImage(bytes, kind);
    } catch {
      throw new AttachRefused(unreadableNote(name));
    }
    try {
      return { name, ...(await fitToTurn(open, name)) };
    } finally {
      open.close();
    }
  });
}
