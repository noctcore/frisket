import type { KeyboardEvent, ReactNode } from 'react';

import { cx } from './cx.ts';
import { roveFocus } from './roving.ts';

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  /** Names the group for screen readers. */
  readonly label: string;
  readonly options: readonly SegmentOption<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly size?: 'sm' | 'md';
  readonly className?: string;
}

const SIZES = { sm: 'h-7 px-2.5', md: 'h-8 px-3' } as const;

/**
 * One choice out of a few, all visible: a radio group. Arrow keys move and select, Home and End
 * jump to the ends, and only the selected segment is in the tab order.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  size = 'md',
  className,
}: SegmentedControlProps<T>) {
  const selectedIndex = Math.max(
    options.findIndex((option) => option.value === value),
    0,
  );
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = roveFocus(event, '[role="radio"]', selectedIndex);
    const option = target === null ? undefined : options[target];
    if (option !== undefined) onChange(option.value);
  };
  const segments = options.map((option, index) => {
    const selected = index === selectedIndex;
    const icon = option.icon === undefined ? null : <span aria-hidden="true">{option.icon}</span>;
    return (
      <button
        key={option.value}
        type="button"
        role="radio"
        aria-checked={selected}
        tabIndex={selected ? 0 : -1}
        onClick={() => {
          onChange(option.value);
        }}
        className={cx(
          'segment press focus-ring inline-flex border border-transparent items-center gap-1.5 whitespace-nowrap rounded-[6px] text-sm font-medium [&_svg]:size-4',
          SIZES[size],
          selected
            ? 'bg-surface text-ink shadow-[0_1px_2px_var(--sh-1)] ring-1 ring-line-2'
            : 'text-ink-2 hover:text-ink',
        )}
      >
        {icon}
        {option.label}
      </button>
    );
  });
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cx(
        'inline-flex items-center gap-0.5 rounded-ctl border border-line bg-surface-2 p-0.5',
        className,
      )}
    >
      {segments}
    </div>
  );
}
