import { z } from 'zod';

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

/** The person pressed Escape inside the frame. */
export const ProofClearMessageSchema = z.strictObject({
  frisket: z.literal(PROOF_MESSAGE_VERSION),
  type: z.literal('clear'),
});

/** A message from a proof frame's overlay to the shell. */
export const ProofFrameMessageSchema = z.discriminatedUnion('type', [
  ProofSelectMessageSchema,
  ProofRectMessageSchema,
  ProofClearMessageSchema,
]);
export type ProofFrameMessage = z.infer<typeof ProofFrameMessageSchema>;

/** The smallest and largest paint scale the shell reports for a proof. */
export const PROOF_MESSAGE_MIN_SCALE = 0.01;
export const PROOF_MESSAGE_MAX_SCALE = 8;

/**
 * A message from the shell to a frame. `hello` tells the overlay the shell's origin (the overlay
 * answers only to the origin that said hello from its parent window); `show` outlines the element
 * with that stamp and instance, or nothing when `stamp` is null; `view` says how much the shell
 * scales the frame's paint, so the overlay can draw its hover outline at a visible width. The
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
    type: z.literal('view'),
    scale: z.number().min(PROOF_MESSAGE_MIN_SCALE).max(PROOF_MESSAGE_MAX_SCALE),
  }),
]);
export type ProofShellMessage = z.infer<typeof ProofShellMessageSchema>;
