/**
 * Where focus goes once a comment leaves the place it was acted on, so a keyboard user is never
 * dropped on the page body: Resolve, Reopen or Remove in the inspector's list moves focus to the
 * row that takes the comment's place; Resolve on a card moves it to the next pin on that proof.
 * The comment leaves only when the sidecar answers, so the plan waits for the list to change.
 */

/** A list the inspector shows: the open comments or the resolved ones. */
export type CommentList = 'open' | 'resolved';

export type FocusPlan =
  /** Acted on in a list row: focus the row now at its index in that list. */
  | { readonly id: string; readonly from: CommentList; readonly index: number }
  /** Resolved on its card: focus the pin now at its index on that proof. */
  | { readonly id: string; readonly from: 'pin'; readonly device: string; readonly index: number };

/** The Comments section, focused when nothing else is left to land on. */
const SECTION = '[data-comments-section]';

/** The control a row takes focus on: its checkbox when open, Reopen when resolved. */
function rowTargets(list: CommentList): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      `${SECTION} [data-comment-list="${list}"] [data-row-focus]`,
    ),
  ];
}

function pinsOn(device: string): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(`[data-device="${device}"] [data-comment-pin]`),
  ];
}

/** The pin of a comment on a proof, or null when that proof does not show it. */
function pinOf(device: string, commentId: string): HTMLElement | null {
  return pinsOn(device).find((pin) => pin.dataset.commentPin === commentId) ?? null;
}

/** Focuses a comment's pin on a proof, as closing its card does. */
export function focusPin(device: string, commentId: string): void {
  pinOf(device, commentId)?.focus();
}

/** The plan for resolving a comment from its card: the pin after it, or the one before. */
export function pinPlan(device: string, commentId: string): FocusPlan {
  const pin = pinOf(device, commentId);
  return {
    id: commentId,
    from: 'pin',
    device,
    index: pin === null ? 0 : pinsOn(device).indexOf(pin),
  };
}

/** The element at the index, or the last one when the list got shorter. */
function at(elements: readonly HTMLElement[], index: number): HTMLElement | null {
  return elements[Math.min(index, elements.length - 1)] ?? null;
}

/** Moves focus as the plan says, once its comment has left. */
export function runFocusPlan(plan: FocusPlan): void {
  const target =
    plan.from === 'pin'
      ? (at(pinsOn(plan.device), plan.index) ?? at(rowTargets('open'), 0))
      : at(rowTargets(plan.from), plan.index);
  (target ?? document.querySelector<HTMLElement>(SECTION))?.focus();
}
