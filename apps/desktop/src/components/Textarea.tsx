import { type TextareaHTMLAttributes, useId } from 'react';

import { cx } from './cx.ts';
import { CONTROL_BASE, controlBorder, describedBy, Field, type FieldLabelling } from './Field.tsx';

export interface TextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'aria-label'>, FieldLabelling {
  readonly fieldClassName?: string;
}

/** A multi-line text field with its label, hint and error. */
export function Textarea({
  label,
  hideLabel,
  hint,
  error,
  fieldClassName,
  className,
  id,
  rows = 3,
  ...rest
}: TextareaProps) {
  const fallbackId = useId();
  const textareaId = id ?? fallbackId;
  return (
    <Field
      id={textareaId}
      label={label}
      hideLabel={hideLabel ?? false}
      {...(hint === undefined ? {} : { hint })}
      {...(error === undefined ? {} : { error })}
      className={fieldClassName}
    >
      <textarea
        id={textareaId}
        rows={rows}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(textareaId, hint, error)}
        className={cx(
          CONTROL_BASE,
          controlBorder(error),
          'resize-y py-2 leading-normal',
          className,
        )}
        {...rest}
      />
    </Field>
  );
}
