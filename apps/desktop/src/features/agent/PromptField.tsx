import type { ComponentProps, RefObject } from 'react';

import { useAutogrow } from './PromptField.hooks.ts';

/** The tallest the field grows before it scrolls, in pixels (Tailwind `max-h-48`). */
const MAX_HEIGHT = 192;

export interface PromptFieldProps extends Omit<ComponentProps<'textarea'>, 'ref' | 'value'> {
  readonly fieldRef: RefObject<HTMLTextAreaElement | null>;
  readonly value: string;
}

/**
 * The borderless text field of a prompt box: it grows with what is typed, from its starting rows
 * up to a cap, then scrolls. The surrounding box draws the border and focus.
 */
export function PromptField({ fieldRef, value, className, rows = 3, ...rest }: PromptFieldProps) {
  useAutogrow(fieldRef, value, MAX_HEIGHT);
  return (
    <textarea
      ref={fieldRef}
      rows={rows}
      value={value}
      {...rest}
      className={`block max-h-48 min-h-20 w-full resize-none bg-transparent text-md text-ink outline-none [field-sizing:content] placeholder:text-ink-3 ${className ?? ''}`}
    />
  );
}
