import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

export interface RemoveConfirm {
  /** The row asks whether to remove the comment for good. */
  readonly asking: boolean;
  ask: () => void;
  /** Closes the question without removing; focus goes back to the Remove button. */
  keep: () => void;
  /** The Remove button, focused again when the question closes. */
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  /** Keep, focused when the question opens, so a second press or Enter removes nothing. */
  readonly safeRef: RefObject<HTMLButtonElement | null>;
}

/** The inline question a row asks before Remove deletes a comment from the project for good. */
export function useRemoveConfirm(): RemoveConfirm {
  const [asking, setAsking] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const safeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) safeRef.current?.focus();
  }, [asking]);
  const ask = useCallback(() => {
    setAsking(true);
  }, []);
  const keep = useCallback(() => {
    setAsking(false);
    triggerRef.current?.focus();
  }, []);
  return { asking, ask, keep, triggerRef, safeRef };
}
