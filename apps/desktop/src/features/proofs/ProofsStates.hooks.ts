import { type RefObject, useLayoutEffect, useRef } from 'react';

/** Keeps a scrolling log at its end whenever its text changes, so the newest lines are in view. */
export function useScrolledToEnd(text: string): RefObject<HTMLPreElement | null> {
  const ref = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null) return;
    node.scrollTop = node.scrollHeight;
  }, [text]);
  return ref;
}
