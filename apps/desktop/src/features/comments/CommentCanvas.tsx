import type { CanvasComments } from '../proofs/ProofsCanvas.tsx';
import { pinKey, type PinRects } from '../selection/pin-rects.ts';
import { focusPin, pinPlan } from './comment-focus.ts';
import { commentName } from './comment-request.ts';
import { CommentCard, CommentComposer } from './CommentCard.tsx';
import type { FramePin } from './CommentPin.tsx';
import type { CommentsView, ShownComment } from './Comments.hooks.ts';

/** The rect a proof reports for a comment's element, or null when it shows none. */
function rectIn(rects: PinRects, device: string, shown: ShownComment) {
  const { stamp, index } = shown.comment.element;
  return rects.get(device)?.get(pinKey(stamp, index)) ?? null;
}

/**
 * The proof a comment's card opens under: the proof it was made in when that proof shows the
 * element, else the first shown proof that does.
 */
function cardDevice(rects: PinRects, shown: ShownComment, devices: readonly string[]) {
  const made = shown.comment.element.device;
  const candidates = [made, ...devices].filter((device) => devices.includes(device));
  return candidates.find((device) => rectIn(rects, device, shown) !== null) ?? null;
}

/**
 * What the proofs canvas draws for comments (a plain function: it holds no state): every open comment's pin on each proof that shows
 * its element, the composer under the proof clicked in comment mode, and the open card under the
 * proof that shows its element.
 */
export function commentCanvas(
  view: CommentsView,
  rects: PinRects,
  devices: readonly string[],
): CanvasComments {
  const activeShown = view.open.find((shown) => shown.comment.id === view.active) ?? null;
  const activeDevice = activeShown === null ? null : cardDevice(rects, activeShown, devices);
  {
    const pinsFor = (device: string): FramePin[] =>
      view.open.flatMap((shown) => {
        const rect = rectIn(rects, device, shown);
        if (rect === null || shown.number === null) return [];
        const { comment } = shown;
        return [
          {
            id: comment.id,
            number: shown.number,
            rect,
            label: `Comment ${String(shown.number)} on ${commentName(comment)}: ${comment.text.slice(0, 80)}`,
            active: comment.id === view.active,
          },
        ];
      });
    const belowFor = (device: string) => {
      const { composer } = view;
      if (composer.draft !== null) {
        return composer.draft.selection.device === device ? (
          <CommentComposer
            draft={composer.draft}
            text={composer.text}
            onText={composer.setText}
            saving={composer.saving}
            error={view.error}
            onSave={composer.save}
            onCancel={composer.cancel}
          />
        ) : null;
      }
      if (activeShown === null || activeDevice !== device) return null;
      const { id } = activeShown.comment;
      return (
        <CommentCard
          shown={activeShown}
          sendBlocked={view.sender.blocked}
          sending={view.sender.sending}
          onSend={() => {
            view.sender.send([id]);
          }}
          onResolve={() => {
            view.resolve(id, true, pinPlan(device, id));
          }}
          onClose={() => {
            view.setActive(null);
            // The pin stays; focus goes back to it, where the card was opened from.
            focusPin(device, id);
          }}
        />
      );
    };
    return {
      pinsFor,
      belowFor,
      onPin: (commentId: string) => {
        view.setActive(view.active === commentId ? null : commentId);
      },
    };
  }
}
