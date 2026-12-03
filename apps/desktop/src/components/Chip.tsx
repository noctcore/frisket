import { X } from 'lucide-react';
import type { ReactNode, Ref } from 'react';

import { cx } from './cx.ts';
import { useElementRef } from './element-ref.ts';

export interface ChipProps {
  readonly children: ReactNode;
  readonly icon?: ReactNode;
  /** Makes the chip a toggle button; `selected` shows a neutral ink ring, never the accent. */
  readonly onToggle?: () => void;
  readonly selected?: boolean;
  /** Adds a remove button named "Remove {removeLabel}". */
  readonly onRemove?: () => void;
  readonly removeLabel?: string;
  readonly className?: string;
  /** The toggle button when `onToggle` is set, else the pill itself. */
  readonly ref?: Ref<HTMLElement>;
}

/* `chip` and data-selected carry the forced-colors selection style in components.css. */
const BASE =
  'chip inline-flex h-7 max-w-full items-center gap-1.5 rounded-pill border bg-surface text-sm text-ink-2 [&_svg]:size-3.5 [&_svg]:shrink-0';

/** A pill for a tag, a filter or a piece of context. */
export function Chip({
  children,
  icon,
  onToggle,
  selected = false,
  onRemove,
  removeLabel,
  className,
  ref,
}: ChipProps) {
  const elementRef = useElementRef(ref);
  const leading = icon === undefined ? null : <span aria-hidden="true">{icon}</span>;
  const ring = selected
    ? 'border-ink text-ink shadow-[inset_0_0_0_1px_var(--ink)]'
    : 'border-line-2';
  if (onToggle !== undefined) {
    return (
      <button
        ref={elementRef}
        type="button"
        aria-pressed={selected}
        data-selected={selected || undefined}
        onClick={onToggle}
        className={cx(
          BASE,
          ring,
          'press focus-ring px-3 hover:bg-surface-2 hover:text-ink',
          className,
        )}
      >
        {leading}
        {children}
      </button>
    );
  }
  const remove =
    onRemove === undefined ? null : (
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${removeLabel ?? (typeof children === 'string' ? children : 'item')}`}
        className="press focus-ring -mr-1 grid size-6 place-items-center rounded-pill text-ink-3 hover:bg-surface-3 hover:text-ink"
      >
        <X aria-hidden="true" />
      </button>
    );
  return (
    <span
      ref={elementRef}
      data-selected={selected || undefined}
      className={cx(BASE, ring, remove === null ? 'px-3' : 'pl-3 pr-1', className)}
    >
      {leading}
      <span className="truncate">{children}</span>
      {remove}
    </span>
  );
}
