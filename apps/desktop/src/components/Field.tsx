import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { cx } from './cx.ts';

/** What every text field takes besides its native attributes. */
export interface FieldLabelling {
  /** The visible label, above the field. Required: a placeholder is not a label. */
  readonly label: string;
  /** Keep the label for screen readers only, where the surroundings already say what it is. */
  readonly hideLabel?: boolean;
  readonly hint?: string;
  /** An error message; marks the field invalid and is read with it. */
  readonly error?: string;
}

export interface FieldProps extends FieldLabelling {
  readonly id: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}

/** The ids a field's control points at with aria-describedby. */
export function describedBy(id: string, hint?: string, error?: string): string | undefined {
  const ids = [
    hint === undefined ? null : `${id}-hint`,
    error === undefined ? null : `${id}-error`,
  ];
  const joined = ids.filter((part) => part !== null).join(' ');
  return joined === '' ? undefined : joined;
}

/** Shared look of the text controls. */
export const CONTROL_BASE =
  'focus-ring w-full rounded-ctl border bg-surface px-3 text-sm text-ink placeholder:text-ink-3 transition-colors hover:border-ink-3 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-3';

export function controlBorder(error: string | undefined): string {
  return error === undefined ? 'border-ctl' : 'border-fail';
}

/** Label above, control, then hint and error below. */
export function Field({
  id,
  label,
  hideLabel = false,
  hint,
  error,
  className,
  children,
}: FieldProps) {
  const hintLine =
    hint === undefined ? null : (
      <p id={`${id}-hint`} className="text-sm text-ink-3">
        {hint}
      </p>
    );
  const errorLine =
    error === undefined ? null : (
      <p id={`${id}-error`} className="flex items-center gap-1.5 text-sm font-medium text-fail">
        <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
        {error}
      </p>
    );
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className={hideLabel ? 'sr-only' : 'text-sm font-medium text-ink'}>
        {label}
      </label>
      {children}
      {hintLine}
      {errorLine}
    </div>
  );
}
