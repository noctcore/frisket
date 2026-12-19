import type { SelectionContextWire, TurnImage } from '@frisket/contracts';
import {
  buildSelectionPrompt,
  type SelectionContext,
  selectionSourceMatches,
  trimSelectionContext,
} from '@frisket/core';
import type { TurnInput } from '@frisket/providers';

/** What a `session.send` turns into: the provider's input and the selection the transcript keeps. */
export interface SelectionTurn {
  readonly input: TurnInput;
  readonly selection: SelectionContext | null;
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

/**
 * Builds the turn for a command. Without a selection the text goes as it is. With one, its file,
 * line and column must be exactly what its stamp names (the stamp comes from the page, so a
 * request where they differ is refused, never trusted). Then the
 * context's caps are applied again (the shell applied them, but the sidecar does not rely on it)
 * and the prompt is built around the command; the crop goes along as the image it names, and an
 * image without a crop is dropped. An agent that cannot take images gets the request without
 * the crop, and the prompt says so.
 */
export function selectionTurn(
  text: string,
  selection: SelectionContextWire | undefined,
  images: readonly TurnImage[] | undefined,
  canTakeImages: boolean,
): SelectionTurn {
  if (selection === undefined) return { input: { text }, selection: null };
  if (!selectionSourceMatches(selection)) {
    throw new InvalidParamsError('the selection file, line and column must match its stamp');
  }
  let context = trimSelectionContext(selection);
  if (context.crop !== null && !canTakeImages) {
    context = { ...context, crop: null, cropNote: NO_IMAGES_NOTE };
  }
  const image = context.crop === null ? undefined : images?.[context.crop.image - 1];
  return {
    input: {
      text: buildSelectionPrompt(text, context),
      ...(image === undefined ? {} : { images: [image] }),
    },
    selection: context,
  };
}
