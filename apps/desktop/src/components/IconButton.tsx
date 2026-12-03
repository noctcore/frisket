import type { ComponentProps, ReactNode } from 'react';

import { BUTTON_BASE, BUTTON_VARIANTS, type ButtonVariant } from './Button.tsx';
import { cx } from './cx.ts';
import { useLabelWarning } from './IconButton.hooks.ts';
import { Tooltip } from './Tooltip.tsx';

type NativeButton = Omit<
  ComponentProps<'button'>,
  'aria-label' | 'aria-labelledby' | 'children' | 'title'
>;

export interface IconButtonProps extends NativeButton {
  /** The accessible name. Required: an icon alone names nothing. */
  readonly label: string;
  readonly icon: ReactNode;
  readonly variant?: ButtonVariant;
  readonly size?: 'sm' | 'md';
  /** Show the label as a tooltip on hover and focus. On by default. */
  readonly tooltip?: boolean;
}

const SIZES = { sm: 'size-8', md: 'size-9' } as const;

/** A square button with only an icon. The label is required by the type, not by convention. */
export function IconButton({
  label,
  icon,
  variant = 'ghost',
  size = 'md',
  tooltip = true,
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  useLabelWarning(label);
  const button = (
    <button
      type={type}
      className={cx(BUTTON_BASE, BUTTON_VARIANTS[variant], SIZES[size], className)}
      {...rest}
      aria-label={label}
    >
      <span aria-hidden="true">{icon}</span>
    </button>
  );
  if (!tooltip) return button;
  return (
    <Tooltip content={label} describe={false}>
      {button}
    </Tooltip>
  );
}
