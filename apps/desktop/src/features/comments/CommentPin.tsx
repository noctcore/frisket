import type { ProofRect } from '@frisket/contracts';

import { cx } from '../../components/cx.ts';

/** The pin's size on screen, in pixels; it is drawn at screen size whatever the proof's zoom. */
const PIN = 24;
/** How far the pin reaches over the element's corner, in pixels. */
const OVERLAP = 6;

/** One pin a proof draws: the comment's number at its element. */
export interface FramePin {
  readonly id: string;
  readonly number: number;
  /** The element's box in the page's CSS pixels. */
  readonly rect: ProofRect;
  /** What the pin's name reads: the comment number, the element and the comment. */
  readonly label: string;
  /** Its card is open under the proof. */
  readonly active: boolean;
}

export interface CommentPinProps {
  readonly pin: FramePin;
  readonly scale: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly onOpen: (commentId: string) => void;
}

/**
 * A comment's pin on a proof: its number in a round ink marker just outside the element's top left corner,
 * drawn by the shell above the scaled frame like the selection ring, and kept inside the frame.
 * Pressing it opens the comment's card under the proof; the inspector's list reaches every
 * comment by keyboard too. In forced colors it uses the system button colours.
 */
export function CommentPin({ pin, scale, frameWidth, frameHeight, onOpen }: CommentPinProps) {
  // Just outside the element's top left corner, overlapping it by a few pixels, so the pin points
  // at the element without covering what it is about.
  const left = Math.min(Math.max(pin.rect.x * scale - PIN + OVERLAP, 2), frameWidth - PIN - 2);
  const top = Math.min(Math.max(pin.rect.y * scale - PIN + OVERLAP, 2), frameHeight - PIN - 2);
  return (
    <button
      type="button"
      data-comment-pin={pin.id}
      aria-label={pin.label}
      aria-pressed={pin.active}
      onClick={() => {
        onOpen(pin.id);
      }}
      className={cx(
        'press focus-ring absolute grid size-6 place-items-center rounded-full border-2 text-xs font-semibold tabular-nums shadow-panel forced-color-adjust-none',
        'forced-colors:border-[ButtonText] forced-colors:bg-[ButtonFace] forced-colors:text-[ButtonText]',
        pin.active
          ? 'border-accent-ink bg-accent text-accent-ink forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]'
          : 'border-surface bg-ink text-surface hover:bg-ink-2',
      )}
      style={{ left, top }}
    >
      {pin.number}
    </button>
  );
}
