import { useRouterState } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { focusScreen, isScreenChange } from './route-focus.ts';

/**
 * After each navigation to a new screen, moves focus to its heading and returns the text for the
 * shell's live region, so keyboard and screen reader users know the screen changed. Waits until
 * the route has resolved, so the new screen is on the page.
 */
export function useRouteAnnouncement(): string {
  const resolved = useRouterState({
    select: (state) => (state.status === 'idle' ? state.resolvedLocation?.pathname : undefined),
  });
  const previous = useRef<string | undefined>(undefined);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (resolved === undefined) return;
    const from = previous.current;
    previous.current = resolved;
    if (!isScreenChange(from, resolved)) return;
    setMessage(focusScreen());
  }, [resolved]);
  return message;
}
