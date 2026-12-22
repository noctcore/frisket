import { type RefObject, useLayoutEffect } from 'react';

/** Whether the engine sizes a text field to its content by itself (`field-sizing: content`). */
export function sizesToContent(): boolean {
  return typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');
}

/**
 * Grows a text field with its text up to `maxHeight` pixels, then lets it scroll. Engines that
 * size fields to their content by CSS need nothing; in the others (older WebKit) the height is
 * set from the content each time the text changes.
 */
export function useAutogrow(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  maxHeight: number,
): void {
  useLayoutEffect(() => {
    const field = ref.current;
    if (field === null || sizesToContent()) return;
    field.style.height = 'auto';
    const border = field.offsetHeight - field.clientHeight;
    const content = field.scrollHeight + border;
    field.style.height = `${String(Math.min(content, maxHeight))}px`;
    field.style.overflowY = content > maxHeight ? 'auto' : 'hidden';
  }, [ref, value, maxHeight]);
}
