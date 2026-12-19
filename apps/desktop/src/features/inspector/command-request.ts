import { PROOF_CROP_FAILURES, pngDataUrlData } from '@frisket/contracts';
import { type SelectionContext, type SelectionTrimPart, trimSelectionContext } from '@frisket/core';

import type { SelectionRequest } from '../../lib/session-state.ts';
import type { CaptureOutcome } from '../selection/selection.hooks.ts';
import type { Selection } from '../selection/selection-store.ts';

/** Said when the proof had no element with the stamp any more when the command was sent. */
export const ELEMENT_GONE_NOTE = 'The element was no longer on the page, so no crop was taken.';

/** Said for a crop failure the shell does not know: the page's own words are never forwarded. */
export const CROP_FAILED_NOTE = 'The proof could not take a crop.';

/**
 * The shell's note for the reason a proof gave. The page writes that reason and a page script
 * can answer a capture first, so only the overlay's known reasons pass, word for word.
 */
export function cropFailureNote(failure: string | null): string {
  return PROOF_CROP_FAILURES.find((known) => known === failure) ?? CROP_FAILED_NOTE;
}

/**
 * The request for a command about `selection`: the context the sidecar builds the prompt from,
 * with what the proof answered now (text, outer HTML, styles and crop) or, without an answer,
 * what the click reported and a note saying why the crop is missing. The context's caps are
 * applied here, so the chip shows what the agent gets.
 */
export function commandRequest(selection: Selection, outcome: CaptureOutcome): SelectionRequest {
  const base = {
    stamp: selection.stamp,
    file: selection.path,
    line: selection.source.line,
    column: selection.source.column,
    tag: selection.tag,
    component: selection.component,
  };
  const element = outcome.kind === 'captured' ? outcome.message.element : null;
  const crop = outcome.kind === 'captured' ? outcome.message.crop : null;
  const data = crop === null ? null : pngDataUrlData(crop.png);
  const trimmed: SelectionTrimPart[] = [];
  if (element?.textCut === true) trimmed.push('text');
  if (element?.htmlCut === true) trimmed.push('html');
  const cropNote =
    outcome.kind === 'none'
      ? outcome.note
      : element === null
        ? ELEMENT_GONE_NOTE
        : cropFailureNote(outcome.message.cropFailure);
  const context: SelectionContext = {
    ...base,
    text: element?.text ?? selection.text,
    html: element?.html ?? null,
    styles: element?.styles ?? selection.styles,
    crop:
      crop === null || data === null
        ? null
        : { image: 1, width: crop.width, height: crop.height, thumbnail: crop.thumbnail },
    cropNote: crop === null || data === null ? cropNote : null,
    trimmed,
  };
  return {
    selection: trimSelectionContext(context),
    images: data === null || context.crop === null ? [] : [{ mediaType: 'image/png', data }],
  };
}
