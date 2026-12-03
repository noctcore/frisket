import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { cx } from './cx.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` is the one accent action on a screen; use it once. */
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** A leading icon, decorative: the label carries the meaning. */
  readonly icon?: ReactNode;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border border-transparent bg-accent text-accent-ink hover:bg-[color-mix(in_oklab,var(--accent),var(--ink)_14%)]',
  secondary: 'border border-ctl bg-surface text-ink hover:bg-surface-2',
  ghost: 'border border-transparent text-ink-2 hover:bg-surface-3 hover:text-ink',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-3 text-sm',
  md: 'h-9 gap-2 px-4 text-sm',
};

/** Shared look of every button, exported for IconButton. */
export const BUTTON_BASE =
  'press focus-ring inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-ctl font-medium disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0';

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  className,
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  const leading = icon === undefined ? null : <span aria-hidden="true">{icon}</span>;
  return (
    <button
      type={type}
      className={cx(BUTTON_BASE, VARIANTS[variant], SIZES[size], className)}
      {...rest}
    >
      {leading}
      {children}
    </button>
  );
}

export const BUTTON_VARIANTS = VARIANTS;
