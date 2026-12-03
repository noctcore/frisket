import { type Ref, useId } from 'react';

import { cx } from './cx.ts';

export interface SwitchProps {
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  /** Put the switch after the text (a settings row) instead of before it. */
  readonly trailing?: boolean;
  readonly className?: string;
  /** Reaches the switch button itself, for moving focus to it. */
  readonly ref?: Ref<HTMLButtonElement>;
}

/** An on and off setting that applies at once. Space or Enter toggles it. */
export function Switch({
  label,
  description,
  checked,
  onCheckedChange,
  disabled = false,
  trailing = false,
  className,
  ref,
}: SwitchProps) {
  const id = useId();
  const descriptionLine =
    description === undefined ? null : (
      <span id={`${id}-description`} className="text-sm text-ink-2">
        {description}
      </span>
    );
  return (
    <div
      className={cx(
        'flex items-start gap-3',
        trailing && 'flex-row-reverse justify-between',
        disabled && 'opacity-50',
        className,
      )}
    >
      <button
        ref={ref}
        type="button"
        role="switch"
        id={id}
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={description === undefined ? undefined : `${id}-description`}
        disabled={disabled}
        onClick={() => {
          onCheckedChange(!checked);
        }}
        className="switch-track press focus-ring relative mt-px inline-flex h-5 w-9 after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-[''] shrink-0 items-center rounded-pill p-[3px] disabled:cursor-not-allowed"
      >
        <span aria-hidden="true" className="switch-thumb block size-3.5 rounded-pill" />
      </button>
      <span className="flex min-w-0 flex-col gap-0.5">
        <label id={`${id}-label`} htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {descriptionLine}
      </span>
    </div>
  );
}
