import { type Ref, type RefCallback, useCallback } from 'react';

/**
 * Adapts a caller's `Ref<HTMLElement>` to whichever element a component renders, for components
 * such as Chip that render a button or a span depending on their props.
 */
export function useElementRef<T extends HTMLElement>(
  ref: Ref<HTMLElement> | undefined,
): RefCallback<T> {
  return useCallback(
    (node: T | null) => {
      if (typeof ref === 'function') return ref(node);
      if (ref !== null && ref !== undefined) ref.current = node;
      return undefined;
    },
    [ref],
  );
}
