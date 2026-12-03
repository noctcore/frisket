import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the pointer rests on a trigger before its tooltip shows. Focus shows it at once. */
export const TOOLTIP_DELAY_MS = 400;

export interface TooltipState {
  readonly open: boolean;
  readonly showSoon: () => void;
  readonly showNow: () => void;
  readonly hide: () => void;
}

/** Open state for a tooltip: delayed on hover, immediate on focus, closed on leave, blur or Escape. */
export function useTooltip(delayMs: number = TOOLTIP_DELAY_MS): TooltipState {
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

  useEffect(() => clear, [clear]);

  return { open, showSoon, showNow, hide };
}
