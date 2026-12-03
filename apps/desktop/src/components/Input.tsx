import { type InputHTMLAttributes, useId } from 'react';

import { cx } from './cx.ts';
import { CONTROL_BASE, controlBorder, describedBy, Field, type FieldLabelling } from './Field.tsx';

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'aria-label'>, FieldLabelling {
  /** Class for the wrapper (label, control and messages). */
  readonly fieldClassName?: string;
}

/** A single-line text field with its label, hint and error. */
export function Input({
  label,
  hideLabel,
  hint,
  error,
  fieldClassName,
  className,
  id,
  type = 'text',
  ...rest
}: InputProps) {
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  return (
    <Field
      id={inputId}
      label={label}
      hideLabel={hideLabel ?? false}
      {...(hint === undefined ? {} : { hint })}
      {...(error === undefined ? {} : { error })}
      className={fieldClassName}
    >
      <input
        id={inputId}
        type={type}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(inputId, hint, error)}
        className={cx(CONTROL_BASE, controlBorder(error), 'h-9', className)}
        {...rest}
      />
    </Field>
  );
}
