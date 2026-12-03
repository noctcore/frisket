import { LoaderCircle } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

import { cx } from './cx.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'sm' | 'md';

/** Native button props, `ref` included (React 19 passes it as a prop). */
export interface ButtonProps extends ComponentProps<'button'> {
  /** `primary` is the one accent action on a screen; use it once. */
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** A leading icon, decorative: the label carries the meaning. */
  readonly icon?: ReactNode;
  /** Work is running: shows a spinner in place of the icon and blocks clicks until it ends. */
  readonly busy?: boolean;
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
  'press focus-ring inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-ctl font-medium disabled:not-aria-busy:cursor-not-allowed disabled:not-aria-busy:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0';

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  busy = false,
  className,
  type = 'button',
  disabled,
  children,
  ...rest
}: ButtonProps) {
  const glyph = busy ? <LoaderCircle className="animate-spin" /> : icon;
  const leading = glyph === undefined ? null : <span aria-hidden="true">{glyph}</span>;
  return (
    <button
      type={type}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
      className={cx(
        BUTTON_BASE,
        VARIANTS[variant],
        SIZES[size],
        busy && 'cursor-progress',
        className,
      )}
      {...rest}
    >
      {leading}
      {children}
    </button>
  );
}

export const BUTTON_VARIANTS = VARIANTS;
