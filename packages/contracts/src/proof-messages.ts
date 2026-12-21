import { z } from 'zod';

import { pngDataUrlData, pngSize } from './png.ts';

/**
 * The messages between the shell and the selection overlay inside a proof frame. The overlay is a
 * script the project template's dev server injects into the page (`app/frisket/overlay.ts`); it
 * talks to the shell with `postMessage`.
 *
 * Everything a frame sends is untrusted. The page's own scripts run in the same window as the
 * overlay and the agent writes the app's files, so any of them can post a message that looks
 * like the overlay's. The shell accepts a message only from the current proof origin and from one
 * of its proof frames, and only when it parses here: a version tag, a known type and bounded
 * sizes. A stamp in a message is still only a claim about the source; it reaches a file only
 * through the stamp parser and `projects.readFile`.
 */

/** The version tag every message carries; a message with another version is ignored. */
export const PROOF_MESSAGE_VERSION = 1;

/** The longest stamp (`<file>:<line>:<column>`) a message may carry. */
export const PROOF_MESSAGE_MAX_STAMP = 512;
/** The longest element text a message may carry; the overlay cuts the text to this length. */
export const PROOF_MESSAGE_MAX_TEXT = 200;
/** The most computed style entries a message may carry. */
export const PROOF_MESSAGE_MAX_STYLES = 24;
/** The longest computed style value a message may carry; the overlay cuts values to this length. */
export const PROOF_MESSAGE_MAX_STYLE_VALUE = 200;
/** The highest instance index: which of the elements with the same stamp is meant. */
export const PROOF_MESSAGE_MAX_INDEX = 10_000;
/** The largest coordinate or size of a rect, in CSS pixels. */
export const PROOF_MESSAGE_MAX_COORDINATE = 1_000_000;

/** The longest element text a capture answer may carry; the overlay cuts it and says so. */
export const PROOF_MESSAGE_MAX_DETAIL_TEXT = 2_000;
/** The longest outer HTML a capture answer may carry; the overlay cuts it and says so. */
export const PROOF_MESSAGE_MAX_HTML = 8_000;
/** The longest side of a crop, in pixels. */
export const PROOF_CROP_MAX_EDGE = 768;
/** The longest crop data URL, in characters (about 512 KiB of PNG). */
export const PROOF_CROP_MAX_CHARS = 700_000;
/** The longest side of a crop's thumbnail, in pixels. */
export const PROOF_THUMBNAIL_MAX_EDGE = 120;
/**
 * The longest thumbnail data URL, in characters. It is kept in the transcript, so it stays under
 * the transcript's cut for one string (32 KiB).
 */
export const PROOF_THUMBNAIL_MAX_CHARS = 24_000;
/** The longest reason a frame gives for a crop it could not take. */
export const PROOF_MESSAGE_MAX_FAILURE = 200;

const coordinate = z.number().min(-PROOF_MESSAGE_MAX_COORDINATE).max(PROOF_MESSAGE_MAX_COORDINATE);
const size = z.number().min(0).max(PROOF_MESSAGE_MAX_COORDINATE);

/** An element's box in the frame's viewport, in the page's CSS pixels. */
export const ProofRectSchema = z.strictObject({
  x: coordinate,
  y: coordinate,
  width: size,
  height: size,
});
export type ProofRect = z.infer<typeof ProofRectSchema>;

const StampSchema = z.string().min(1).max(PROOF_MESSAGE_MAX_STAMP);
const IndexSchema = z.number().int().min(0).max(PROOF_MESSAGE_MAX_INDEX);

export const ProofStyleSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z-]{0,39}$/),
  value: z.string().max(PROOF_MESSAGE_MAX_STYLE_VALUE),
});
export type ProofStyle = z.infer<typeof ProofStyleSchema>;

/** The person clicked an element in this frame. */
export const ProofSelectMessageSchema = z.strictObject({
  frisket: z.literal(PROOF_MESSAGE_VERSION),
  type: z.literal('select'),
  stamp: StampSchema,
  index: IndexSchema,
  /** The element's tag name, lower case. */
  tag: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  /** The `data-component` name when the element is a component's outermost element. */
  component: z
    .string()
    .regex(/^[A-Z][A-Za-z0-9]{0,79}$/)
    .nullable(),
  rect: ProofRectSchema,
  text: z.string().max(PROOF_MESSAGE_MAX_TEXT),
  styles: z.array(ProofStyleSchema).max(PROOF_MESSAGE_MAX_STYLES),
});
export type ProofSelectMessage = z.infer<typeof ProofSelectMessageSchema>;

/**
 * Where the selected element is in this frame now, after a show, a scroll, a resize or a hot
 * reload; `rect` is null when the frame has no element with the stamp any more.
 */
export const ProofRectMessageSchema = z.strictObject({
  frisket: z.literal(PROOF_MESSAGE_VERSION),
  type: z.literal('rect'),
  stamp: StampSchema,
  index: IndexSchema,
  rect: ProofRectSchema.nullable(),
  /** The element's text now (a hot reload can change it); empty when `rect` is null. */
  text: z.string().max(PROOF_MESSAGE_MAX_TEXT),
});
export type ProofRectMessage = z.infer<typeof ProofRectMessageSchema>;

/** Names one capture request, so its answer can be matched to it. */
export const ProofCaptureIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/**
 * A PNG data URL of at most `maxChars` characters whose header says it is at most `maxEdge`
 * pixels on each side. Anything else (another format, text, a bigger image) is refused.
 */
function pngDataUrl(maxChars: number, maxEdge: number) {
  return z
    .string()
    .max(maxChars)
    .refine(
      (value) => {
        const data = pngDataUrlData(value);
        const size = data === null ? null : pngSize(data);
        return size !== null && size.width <= maxEdge && size.height <= maxEdge;
      },
      `must be a PNG data URL of at most ${String(maxEdge)} pixels a side`,
    );
}

const pixels = (max: number) => z.number().int().min(1).max(max);

/** A crop of the selected element as the frame painted it, with a small thumbnail. */
export const ProofCropSchema = z
  .strictObject({
    png: pngDataUrl(PROOF_CROP_MAX_CHARS, PROOF_CROP_MAX_EDGE),
    width: pixels(PROOF_CROP_MAX_EDGE),
    height: pixels(PROOF_CROP_MAX_EDGE),
    thumbnail: pngDataUrl(PROOF_THUMBNAIL_MAX_CHARS, PROOF_THUMBNAIL_MAX_EDGE),
  })
  .refine((crop) => {
    const data = pngDataUrlData(crop.png);
    const size = data === null ? null : pngSize(data);
    return size?.width === crop.width && size.height === crop.height;
  }, 'width and height must be the PNG size');
export type ProofCrop = z.infer<typeof ProofCropSchema>;

/** The selected element's text, outer HTML and styles as a capture found them. */
export const ProofElementDetailSchema = z.strictObject({
  text: z.string().max(PROOF_MESSAGE_MAX_DETAIL_TEXT),
  /** The overlay cut the text to the cap. */
  textCut: z.boolean(),
  html: z.string().max(PROOF_MESSAGE_MAX_HTML),
  htmlCut: z.boolean(),
  styles: z.array(ProofStyleSchema).max(PROOF_MESSAGE_MAX_STYLES),
});
export type ProofElementDetail = z.infer<typeof ProofElementDetailSchema>;

/**
 * Why the overlay could not take a crop, in the words it sends. The page writes `cropFailure`, so
 * the shell shows and forwards only one of these, and a generic note for anything else.
 */
export const PROOF_CROP_FAILURES = [
  'The element has no size on this page.',
  'The element holds too many others to crop.',
  'The element is too detailed to crop.',
  'This page cannot draw the crop.',
  'The crop took too long to draw.',
  'The page could not draw the crop.',
  'This browser does not let the page read its own crop.',
  'The crop is too large to send.',
  'The crop is too detailed.',
] as const;

/**
 * The answer to a `capture`: the element's detail (null when the frame has no element with the
 * stamp) and its crop, or why the crop could not be taken.
 */
export const ProofCapturedMessageSchema = z.strictObject({
  frisket: z.literal(PROOF_MESSAGE_VERSION),
  type: z.literal('captured'),
  id: ProofCaptureIdSchema,
  stamp: StampSchema,
  index: IndexSchema,
  element: ProofElementDetailSchema.nullable(),
  crop: ProofCropSchema.nullable(),
  cropFailure: z.string().max(PROOF_MESSAGE_MAX_FAILURE).nullable(),
});
export type ProofCapturedMessage = z.infer<typeof ProofCapturedMessageSchema>;

/** The most elements the shell asks a frame to keep track of for comment pins. */
export const PROOF_MESSAGE_MAX_PINS = 200;

/** One element the shell pins a comment to: its stamp and instance. */
export const ProofPinSchema = z.strictObject({ stamp: StampSchema, index: IndexSchema });
export type ProofPin = z.infer<typeof ProofPinSchema>;

/**
 * Where the pinned elements are in this frame now, after a `pins`, a scroll, a resize or a hot
 * reload, in the order they were asked for; `rect` is null for an element the frame does not
 * have.
 */
export const ProofPinRectsMessageSchema = z.strictObject({
  frisket: z.literal(PROOF_MESSAGE_VERSION),
  type: z.literal('pinRects'),
  pins: z
    .array(
      z.strictObject({ stamp: StampSchema, index: IndexSchema, rect: ProofRectSchema.nullable() }),
    )
    .max(PROOF_MESSAGE_MAX_PINS),
});
export type ProofPinRectsMessage = z.infer<typeof ProofPinRectsMessageSchema>;

/** The person pressed Escape inside the frame. */
export const ProofClearMessageSchema = z.strictObject({
  frisket: z.literal(PROOF_MESSAGE_VERSION),
  type: z.literal('clear'),
});

/**
 * The protocol version of the overlay this build ships. The overlay answers every hello from the
 * studio with a `ready` carrying it; an overlay that never answers is an older copy (a project
 * made before Select was opt in keeps the script it was created with) and is treated as legacy.
 */
export const PROOF_OVERLAY_PROTOCOL = 2;

/** The overlay says it heard the studio's hello, and which protocol it speaks. */
export const ProofReadyMessageSchema = z.strictObject({
  frisket: z.literal(PROOF_MESSAGE_VERSION),
  type: z.literal('ready'),
  protocol: z.number().int().min(1).max(1_000),
});
export type ProofReadyMessage = z.infer<typeof ProofReadyMessageSchema>;

/** A message from a proof frame's overlay to the shell. */
export const ProofFrameMessageSchema = z.discriminatedUnion('type', [
  ProofSelectMessageSchema,
  ProofRectMessageSchema,
  ProofClearMessageSchema,
  ProofCapturedMessageSchema,
  ProofPinRectsMessageSchema,
  ProofReadyMessageSchema,
]);
export type ProofFrameMessage = z.infer<typeof ProofFrameMessageSchema>;

/** The smallest and largest paint scale the shell reports for a proof. */
export const PROOF_MESSAGE_MIN_SCALE = 0.01;
export const PROOF_MESSAGE_MAX_SCALE = 8;

/**
 * A message from the shell to a frame. `hello` tells the overlay the shell's origin (the overlay
 * answers only to the origin that said hello from its parent window); `show` outlines the element
 * with that stamp and instance, or nothing when `stamp` is null; `capture` asks for that element's
 * detail and crop, answered by one `captured` with the same id; `pins` names the elements
 * comments are pinned to, which the overlay then measures and reports in `pinRects` (an empty
 * list stops it); `view` says how much the shell
 * scales the frame's paint, so the overlay can draw its hover outline at a visible width; `mode`
 * says whether selecting is on. The overlay starts with it off and, until the shell turns it on,
 * leaves every click, hover and key to the page and posts no selection. The
 * shell always posts with the proof origin as the target origin, never `*`.
 */
export const ProofShellMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ frisket: z.literal(PROOF_MESSAGE_VERSION), type: z.literal('hello') }),
  z.strictObject({
    frisket: z.literal(PROOF_MESSAGE_VERSION),
    type: z.literal('show'),
    stamp: StampSchema.nullable(),
    index: IndexSchema,
  }),
  z.strictObject({
    frisket: z.literal(PROOF_MESSAGE_VERSION),
    type: z.literal('capture'),
    id: ProofCaptureIdSchema,
    stamp: StampSchema,
    index: IndexSchema,
  }),
  z.strictObject({
    frisket: z.literal(PROOF_MESSAGE_VERSION),
    type: z.literal('pins'),
    pins: z.array(ProofPinSchema).max(PROOF_MESSAGE_MAX_PINS),
  }),
  z.strictObject({
    frisket: z.literal(PROOF_MESSAGE_VERSION),
    type: z.literal('mode'),
    select: z.boolean(),
  }),
  z.strictObject({
    frisket: z.literal(PROOF_MESSAGE_VERSION),
    type: z.literal('view'),
    scale: z.number().min(PROOF_MESSAGE_MIN_SCALE).max(PROOF_MESSAGE_MAX_SCALE),
  }),
]);
export type ProofShellMessage = z.infer<typeof ProofShellMessageSchema>;
