import { type RefObject, useLayoutEffect, useRef } from 'react';

/** The move buttons of one frame, by their accessible names. */
const moveLabel = (label: string, direction: 'earlier' | 'later'): string =>
  `Move ${label} ${direction}`;

/**
 * Keeps keyboard focus on a frame's move control after the move. Reordering the frames moves
 * their DOM nodes, which can drop focus, and a frame that reaches the first or last place
 * disables the button that was pressed; focus then goes to the frame's other move button.
 */
export function useMoveFocus(): {
  readonly canvas: RefObject<HTMLDivElement | null>;
  readonly moved: (label: string, step: -1 | 1) => void;
} {
  const canvas = useRef<HTMLDivElement>(null);
  const pending = useRef<{ readonly label: string; readonly step: -1 | 1 } | null>(null);
  useLayoutEffect(() => {
    const target = pending.current;
    const root = canvas.current;
    if (target === null || root === null) return;
    pending.current = null;
    const order =
      target.step === -1 ? (['earlier', 'later'] as const) : (['later', 'earlier'] as const);
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button[aria-label]')];
    for (const direction of order) {
      const name = moveLabel(target.label, direction);
      const button = buttons.find((candidate) => candidate.getAttribute('aria-label') === name);
      if (button === undefined || button.disabled) continue;
      button.focus();
      return;
    }
  });
  return {
    canvas,
    moved: (label, step) => {
      pending.current = { label, step };
    },
  };
}
