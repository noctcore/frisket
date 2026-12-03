import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the pointer rests on a trigger before its tooltip shows. Focus shows it at once. */
export const TOOLTIP_DELAY_MS = 400;
/**
 * How long a hover tooltip stays after the pointer leaves, so the pointer can cross onto the
 * tooltip itself (WCAG 1.4.13: hoverable). The tooltip sits inside the trigger's wrapper, so
 * entering it counts as entering the wrapper again and cancels the close.
 */
export const TOOLTIP_HIDE_DELAY_MS = 150;

export interface TooltipState {
  readonly open: boolean;
  readonly showSoon: () => void;
  readonly showNow: () => void;
  readonly hide: () => void;
  readonly hideSoon: () => void;
}

/**
 * Open state for a tooltip: delayed on hover, immediate on focus, closed shortly after the pointer
 * leaves, and at once on blur or Escape.
 */
export function useTooltip(
  delayMs: number = TOOLTIP_DELAY_MS,
  hideDelayMs: number = TOOLTIP_HIDE_DELAY_MS,
): TooltipState {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clear = useCallback(() => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  const showSoon = useCallback(() => {
    clear();
    timer.current = setTimeout(() => {
      setOpen(true);
    }, delayMs);
  }, [clear, delayMs]);

  const showNow = useCallback(() => {
    clear();
    setOpen(true);
  }, [clear]);

  const hide = useCallback(() => {
    clear();
    setOpen(false);
  }, [clear]);

  const hideSoon = useCallback(() => {
    clear();
    timer.current = setTimeout(() => {
      setOpen(false);
    }, hideDelayMs);
  }, [clear, hideDelayMs]);

  useEffect(() => clear, [clear]);

  return { open, showSoon, showNow, hide, hideSoon };
}
