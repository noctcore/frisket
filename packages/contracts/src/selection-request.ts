import { z } from 'zod';

import { COMMENTS_PER_TURN_MAX, CommentTextSchema } from './comments.ts';
import { pngDataUrlData, pngSize } from './png.ts';
import {
  PROOF_CROP_MAX_EDGE,
  PROOF_MESSAGE_MAX_DETAIL_TEXT,
  PROOF_MESSAGE_MAX_FAILURE,
  PROOF_MESSAGE_MAX_HTML,
  PROOF_MESSAGE_MAX_STAMP,
  PROOF_MESSAGE_MAX_STYLES,
  PROOF_THUMBNAIL_MAX_CHARS,
  PROOF_THUMBNAIL_MAX_EDGE,
  ProofStyleSchema,
} from './proof-messages.ts';

/**
 * The wire form of the selection context (`SelectionContext` in `@frisket/core`, which defines
 * it): what a command from the inspector says about the selected element. The bounds here are
 * the transport's; the sidecar applies the context's own caps again before it builds the prompt.
 */

const position = z.number().int().min(1).max(999_999_999);

/** No control characters (newlines included): these values go into the prompt as one line. */
const ONE_LINE = /^[^\p{Cc}]*$/u;

/**
 * The most images one turn may carry: a selection's crop and the pictures the person attached
 * share it. Three of the largest size stay under the 4 MiB line the transport reads.
 */
export const TURN_IMAGES_MAX = 3;

/**
 * The most characters of text one turn carries. With three images of the longest data, the
 * selection context and JSON escaping at its worst, it keeps a `session.send` line under the
 * 4 MiB the transport reads.
 */
export const TURN_TEXT_MAX_CHARS = 100_000;

/** The longest side of an image a turn carries, in pixels (the UI scales attachments to it). */
export const TURN_IMAGE_MAX_EDGE = 1024;

/** The longest base64 data of one image a turn carries (about 650 KB of PNG). */
export const TURN_IMAGE_MAX_CHARS = 900_000;

export const SelectionCropSchema = z.strictObject({
  /** Which image of the turn holds the crop, counting from 1. */
  image: z.number().int().min(1).max(TURN_IMAGES_MAX),
  width: z.number().int().min(1).max(PROOF_CROP_MAX_EDGE),
  height: z.number().int().min(1).max(PROOF_CROP_MAX_EDGE),
  thumbnail: z
    .string()
    .max(PROOF_THUMBNAIL_MAX_CHARS)
    .refine((value) => {
      const data = pngDataUrlData(value);
      const size = data === null ? null : pngSize(data);
      return (
        size !== null &&
        size.width <= PROOF_THUMBNAIL_MAX_EDGE &&
        size.height <= PROOF_THUMBNAIL_MAX_EDGE
      );
    }, 'must be a small PNG data URL')
    .nullable(),
});

export const SelectionTrimPartSchema = z.enum(['text', 'html', 'styles']);

export const SelectionContextSchema = z.strictObject({
  stamp: z.string().min(1).max(PROOF_MESSAGE_MAX_STAMP).regex(ONE_LINE),
  /** A project path (`app/src/...`); the sidecar only puts it in the prompt, it reads no file. */
  file: z.string().min(1).max(PROOF_MESSAGE_MAX_STAMP).regex(ONE_LINE),
  line: position,
  column: position,
  tag: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  component: z
    .string()
    .regex(/^[A-Z][A-Za-z0-9]{0,79}$/)
    .nullable(),
  text: z.string().max(PROOF_MESSAGE_MAX_DETAIL_TEXT),
  html: z.string().max(PROOF_MESSAGE_MAX_HTML).nullable(),
  styles: z.array(ProofStyleSchema).max(PROOF_MESSAGE_MAX_STYLES),
  crop: SelectionCropSchema.nullable(),
  cropNote: z.string().max(PROOF_MESSAGE_MAX_FAILURE).regex(ONE_LINE).nullable(),
  trimmed: z.array(SelectionTrimPartSchema).max(3),
});
export type SelectionContextWire = z.infer<typeof SelectionContextSchema>;

/**
 * One comment a Send to agent carries: the person's words and the element it is pinned to. A
 * comment goes without a crop, so its context names none.
 */
export const CommentRequestSchema = z.strictObject({
  comment: CommentTextSchema,
  selection: SelectionContextSchema.refine(
    (context) => context.crop === null,
    'a comment goes without a crop',
  ),
});
export type CommentRequestWire = z.infer<typeof CommentRequestSchema>;

/** The comments of one Send to agent, at least one. */
export const CommentRequestsSchema = z
  .array(CommentRequestSchema)
  .min(1)
  .max(COMMENTS_PER_TURN_MAX);

/** An image a turn sends to the agent: base64 PNG data, checked by its header. */
export const TurnImageSchema = z
  .strictObject({
    mediaType: z.literal('image/png'),
    data: z.string().max(TURN_IMAGE_MAX_CHARS),
  })
  .refine(
    (image) => {
      const size = pngSize(image.data);
      return (
        size !== null && size.width <= TURN_IMAGE_MAX_EDGE && size.height <= TURN_IMAGE_MAX_EDGE
      );
    },
    `must be PNG data of at most ${String(TURN_IMAGE_MAX_EDGE)} pixels a side`,
  );
export type TurnImage = z.infer<typeof TurnImageSchema>;
