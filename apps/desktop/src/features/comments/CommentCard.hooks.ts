import { type RefObject, useEffect, useRef } from 'react';

/** Focuses the composer's field when it opens, and again when it moves to another element. */
export function useFocusOnOpen(key: string): RefObject<HTMLTextAreaElement | null> {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
  }, [key]);
  return field;
}
