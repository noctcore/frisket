import { ChevronDown } from 'lucide-react';
import { type ComponentProps, useId } from 'react';

import { cx } from './cx.ts';
import { CONTROL_BASE, controlBorder, describedBy, Field, type FieldLabelling } from './Field.tsx';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectProps
  extends Omit<ComponentProps<'select'>, 'aria-label' | 'children'>, FieldLabelling {
  readonly options: readonly SelectOption[];
  /** Class for the wrapper (label, control and messages). */
  readonly fieldClassName?: string;
}

/**
 * One choice from a list too long for a segmented control: the native select, so the keyboard,
 * screen readers and the OS picker all work, dressed like the other fields.
 */
export function Select({
  label,
  hideLabel,
  hint,
  error,
  options,
  fieldClassName,
  className,
  id,
  ...rest
}: SelectProps) {
  const fallbackId = useId();
  const selectId = id ?? fallbackId;
  const items = options.map((option) => (
    <option key={option.value} value={option.value}>
      {option.label}
    </option>
  ));
  return (
    <Field
      id={selectId}
      label={label}
      hideLabel={hideLabel ?? false}
      {...(hint === undefined ? {} : { hint })}
      {...(error === undefined ? {} : { error })}
      className={fieldClassName}
    >
      <div className="relative">
        <select
          id={selectId}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(selectId, hint, error)}
          className={cx(CONTROL_BASE, controlBorder(error), 'h-9 appearance-none pr-9', className)}
          {...rest}
        >
          {items}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-2"
        />
      </div>
    </Field>
  );
}
