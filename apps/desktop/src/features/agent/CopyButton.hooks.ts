import { useCallback, useEffect, useRef, useState } from 'react';

export type CopyState = 'idle' | 'copied' | 'failed';

/** How long "Copied" (or "Copy failed") stays before the button reads Copy again. */
export const COPY_RESET_MS = 1600;

/**
 * Copies a text to the clipboard and keeps the outcome for a moment, so the button can say it.
 * The clipboard is missing outside a secure context, so a missing one counts as a failure.
 */
export function useCopy(text: string): { readonly state: CopyState; copy: () => void } {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const settle = useCallback((next: CopyState) => {
    setState(next);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setState('idle');
    }, COPY_RESET_MS);
  }, []);
  const copy = useCallback(() => {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard === undefined) {
      settle('failed');
      return;
    }
    clipboard.writeText(text).then(
      () => {
        settle('copied');
      },
      () => {
        settle('failed');
      },
    );
  }, [settle, text]);
  return { state, copy };
}
