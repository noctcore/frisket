import { useCallback, useEffect, useRef, useState } from 'react';

/** Within this many pixels of the end, the list counts as at the end. */
const PIN_SLACK = 48;

export interface StickToBottom {
  readonly ref: React.RefObject<HTMLDivElement | null>;
  /** The list shows its end; false once the person scrolled up to read. */
  readonly atEnd: boolean;
  /** Scrolls to the end, pins the list there again and moves focus to the list. */
  readonly toEnd: () => void;
}

/**
 * Keeps a scrolling list pinned to its end while new content arrives, unless the person
 * scrolled up to read; then it stays where they are, and `atEnd` turns false so a button can
 * offer the way back.
 */
export function useStickToBottom(content: unknown): StickToBottom {
  const ref = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  // True while the list glides to its end after Jump to latest: the scroll events of that glide
  // say "not at the end yet" and must not unpin it, or text streaming in would be left behind.
  const landing = useRef(false);
  const [atEnd, setAtEnd] = useState(true);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const onScroll = () => {
      const end = element.scrollHeight - element.scrollTop - element.clientHeight < PIN_SLACK;
      if (landing.current) {
        if (end) landing.current = false;
        return;
      }
      pinned.current = end;
      setAtEnd(end);
    };
    const onScrollEnd = () => {
      landing.current = false;
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    element.addEventListener('scrollend', onScrollEnd);
    return () => {
      element.removeEventListener('scroll', onScroll);
      element.removeEventListener('scrollend', onScrollEnd);
    };
  }, []);
  useEffect(() => {
    const element = ref.current;
    if (element !== null && pinned.current) element.scrollTop = element.scrollHeight;
  }, [content]);
  const toEnd = useCallback(() => {
    const element = ref.current;
    if (element === null) return;
    pinned.current = true;
    landing.current = true;
    setAtEnd(true);
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    // The button goes away once the end shows, so focus moves to the list it scrolled.
    element.focus({ preventScroll: true });
  }, []);
  return { ref, atEnd, toEnd };
}
