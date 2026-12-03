import { useId } from 'react';

import { cx } from './cx.ts';

export interface ProgressBarProps {
  /** The visible label above the bar; it also names the progressbar. */
  readonly label: string;
  /** 0 to `max`. Leave it out while the amount of work is unknown. */
  readonly value?: number;
  readonly max?: number;
  /** Text after the label, for example "3 of 8". Defaults to the percentage. */
  readonly valueText?: string;
  readonly className?: string;
}

/** A progress bar with its label. The fill is ink: progress is not a selection or an action. */
export function ProgressBar({ label, value, max = 100, valueText, className }: ProgressBarProps) {
  const labelId = useId();
  const known = value !== undefined;
  const fraction = known ? Math.min(Math.max(value / max, 0), 1) : 0;
  const percent = Math.round(fraction * 100);
  const shown = valueText ?? (known ? `${String(percent)}%` : null);
  const fill = known ? (
    <div
      className="progress-fill h-full w-full rounded-pill bg-ink"
      style={{ transform: `scaleX(${String(fraction)})` }}
    />
  ) : (
    <div className="progress-indeterminate h-full rounded-pill bg-ink" />
  );
  const amount = shown === null ? null : <span className="mono text-ink-2">{shown}</span>;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span id={labelId} className="font-medium text-ink">
          {label}
        </span>
        {amount}
      </div>
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={known ? 0 : undefined}
        aria-valuemax={known ? max : undefined}
        aria-valuenow={known ? Math.min(Math.max(value, 0), max) : undefined}
        aria-valuetext={known ? (valueText ?? `${String(percent)}%`) : undefined}
        className="progress-track h-1.5 overflow-hidden rounded-pill bg-surface-3"
      >
        {fill}
      </div>
    </div>
  );
}
