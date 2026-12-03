import { type FocusEvent, type KeyboardEvent, type ReactNode, useId } from 'react';

import { cx } from './cx.ts';
import { useTooltip } from './Tooltip.hooks.ts';

export type TooltipSide = 'top' | 'bottom' | 'right';

export interface TooltipTriggerProps {
  readonly 'aria-describedby': string | undefined;
}

export interface TooltipProps {
  readonly content: string;
  readonly side?: TooltipSide;
  /**
   * Link the tooltip to the trigger with aria-describedby. Off when the tooltip repeats the
   * trigger's own name (an icon button), so a screen reader does not say it twice.
   */
  readonly describe?: boolean;
  /** The trigger. Pass a function to receive aria-describedby and spread it on the trigger. */
  readonly children: ReactNode | ((trigger: TooltipTriggerProps) => ReactNode);
}

const SIDES: Record<TooltipSide, string> = {
  top: 'bottom-full left-1/2 mb-2 -translate-x-1/2 origin-bottom',
  bottom: 'top-full left-1/2 mt-2 -translate-x-1/2 origin-top',
  right: 'left-full top-1/2 ml-2 -translate-y-1/2 origin-left',
};

/** Keyboard focus shows the tooltip; a mouse click that focuses the trigger does not. */
function isFocusVisible(element: Element): boolean {
  try {
    return element.matches(':focus-visible');
  } catch {
    return true;
  }
}

/** A short text label for a control, shown on hover after a delay and at once on focus. */
export function Tooltip({ content, side = 'top', describe = true, children }: TooltipProps) {
  const id = useId();
  const { open, showSoon, showNow, hide } = useTooltip();
  const describedBy = describe && open ? id : undefined;
  const trigger =
    typeof children === 'function' ? children({ 'aria-describedby': describedBy }) : children;
  const onFocus = (event: FocusEvent) => {
    if (isFocusVisible(event.target)) showNow();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !open) return;
    event.stopPropagation();
    hide();
  };
  const bubble = open ? (
    <span
      id={id}
      role="tooltip"
      className={cx(
        'pop-in pointer-events-none absolute z-30 w-max max-w-60 rounded-ctl bg-ink px-2 py-1 text-sm font-medium text-surface shadow-panel',
        SIDES[side],
      )}
    >
      {content}
    </span>
  ) : null;
  return (
    <span
      className="relative inline-flex"
      onPointerEnter={showSoon}
      onPointerLeave={hide}
      onFocus={onFocus}
      onBlur={hide}
      onKeyDown={onKeyDown}
    >
      {trigger}
      {bubble}
    </span>
  );
}
