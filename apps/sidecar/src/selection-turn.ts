import type { CommentRequestWire, SelectionContextWire, TurnImage } from '@frisket/contracts';
import {
  buildCommentsPrompt,
  buildSelectionPrompt,
  type CommentRequest,
  type SelectionContext,
  selectionSourceMatches,
  trimSelectionContext,
} from '@frisket/core';
import type { TurnInput } from '@frisket/providers';

/** What a `session.send` turns into: the provider's input and the selection the transcript keeps. */
export interface SelectionTurn {
  readonly input: TurnInput;
  readonly selection: SelectionContext | null;
  /** The comments a Send to agent carried, as the prompt used them, or null. */
  readonly comments: readonly CommentRequest[] | null;
}

/** A request whose parameters parse but do not hold together; the wire calls it `invalid-params`. */
export class InvalidParamsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidParamsError';
  }
}

/** Said in the prompt and the chip when the session's agent cannot take images. */
export const NO_IMAGES_NOTE = 'This agent cannot take images.';

/** Added to the text of a turn whose pictures an agent that cannot take images never sees. */
export function noAttachmentsNote(count: number): string {
  return `The person attached ${String(count)} ${count === 1 ? 'image' : 'images'}, but ${NO_IMAGES_NOTE.charAt(0).toLowerCase()}${NO_IMAGES_NOTE.slice(1)}`;
}

/**
 * Builds the turn for a command. Without a selection the text goes as it is. With one, its file,
 * line and column must be exactly what its stamp names (the stamp comes from the page, so a
 * request where they differ is refused, never trusted). Then the
 * context's caps are applied again (the shell applied them, but the sidecar does not rely on it)
 * and the prompt is built around the command. The images go along as they came (the crop is one
 * of them, and the pictures the person attached are the rest). An agent that cannot take images
 * gets the request without them, and the prompt says so.
 */
export function selectionTurn(
  text: string,
  selection: SelectionContextWire | undefined,
  images: readonly TurnImage[] | undefined,
  canTakeImages: boolean,
  comments?: readonly CommentRequestWire[],
): SelectionTurn {
  if (comments !== undefined) return commentsTurn(text, comments);
  const sent = images ?? [];
  if (selection === undefined) {
    if (sent.length === 0) return { input: { text }, selection: null, comments: null };
    return {
      input: canTakeImages
        ? { text, images: sent }
        : { text: `${text}\n\n${noAttachmentsNote(sent.length)}` },
      selection: null,
      comments: null,
    };
  }
  if (!selectionSourceMatches(selection)) {
    throw new InvalidParamsError('the selection file, line and column must match its stamp');
  }
  let context = trimSelectionContext(selection);
  if (context.crop !== null && !canTakeImages) {
    context = { ...context, crop: null, cropNote: NO_IMAGES_NOTE };
  }
  const prompt = buildSelectionPrompt(text, context);
  const extras = sent.length - (selection.crop === null ? 0 : 1);
  return {
    input: {
      text: !canTakeImages && extras > 0 ? `${prompt}\n\n${noAttachmentsNote(extras)}` : prompt,
      ...(canTakeImages && sent.length > 0 ? { images: sent } : {}),
    },
    selection: context,
    comments: null,
  };
}

/**
 * Builds the turn for comments sent together. Every comment's file, line and column must be what
 * its stamp names, or the whole request is refused; the caps are applied to each element again
 * and the prompt puts each comment, the person's own words, above its element. Comments go
 * without a crop.
 */
function commentsTurn(text: string, comments: readonly CommentRequestWire[]): SelectionTurn {
  if (!comments.every((comment) => selectionSourceMatches(comment.selection))) {
    throw new InvalidParamsError('every comment file, line and column must match its stamp');
  }
  const requests = comments.map((comment) => ({
    comment: comment.comment,
    selection: trimSelectionContext({ ...comment.selection, crop: null }),
  }));
  return {
    input: { text: buildCommentsPrompt(text, requests) },
    selection: null,
    comments: requests,
  };
}
