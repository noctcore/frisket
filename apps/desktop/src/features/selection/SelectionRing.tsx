import type { ProofRect } from '@frisket/contracts';

import { measurement } from './selection-text.ts';

/** The tag sits below the ring, or above it when the ring ends this close to the frame's bottom. */
const TAG_ROOM = 28;
/** About how wide the tag is per character, plus its padding, to keep it inside the frame. */
const TAG_CHAR = 8;
const TAG_PADDING = 14;
/** The ring stands this far outside the element, so the element's own edge stays visible. */
const GAP = 2;

export interface SelectionRingProps {
  readonly rect: ProofRect;
  /** The proof's paint scale: the ring is drawn at screen size, not scaled with the page. */
  readonly scale: number;
  /** The frame's shown width and height in screen pixels. */
  readonly frameWidth: number;
  readonly frameHeight: number;
}

/**
 * The selection on one proof: a solid accent ring around the element and its measurement tag
 * (width by height in the page's CSS pixels). The shell draws it above the scaled frame, so it
 * stays crisp and legible at any zoom; the frame clips it at its edges. The ring carries a thin
 * accent-ink edge on both sides, so it reads on a light or a dark page in either theme. Hidden
 * from assistive tech: the inspector names the selection and its sizes. In forced colors the
 * ring and tag use the system highlight colours.
 */
export function SelectionRing({ rect, scale, frameWidth, frameHeight }: SelectionRingProps) {
  if (rect.width === 0 && rect.height === 0) return null;
  const left = rect.x * scale - GAP;
  const top = rect.y * scale - GAP;
  const width = rect.width * scale + GAP * 2;
  const height = rect.height * scale + GAP * 2;
  const label = measurement(rect);
  const above = top + height + TAG_ROOM > frameHeight && top > TAG_ROOM;
  const tagWidth = label.length * TAG_CHAR + TAG_PADDING;
  const flush = left + tagWidth > frameWidth ? { right: -2 } : { left: -2 };
  const edge = above ? { bottom: 'calc(100% + 4px)' } : { top: 'calc(100% + 4px)' };
  return (
    <div
      aria-hidden="true"
      data-selection-ring=""
      className="pointer-events-none absolute rounded-[3px] border-2 border-accent shadow-[0_0_0_1px_var(--accent-ink),inset_0_0_0_1px_var(--accent-ink)] forced-color-adjust-none forced-colors:border-[Highlight]"
      style={{ left, top, width, height }}
    >
      <span
        className="mono absolute whitespace-nowrap rounded-[4px] bg-accent px-1.5 leading-5 text-accent-ink forced-color-adjust-none forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]"
        style={{ ...flush, ...edge }}
      >
        {label}
      </span>
    </div>
  );
}
