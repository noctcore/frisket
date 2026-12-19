import { useRouterState } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { focusScreen, isScreenChange } from './route-focus.ts';

/** The gap between clearing the live region and setting it, so a screen reader sees a change. */
const ANNOUNCE_DELAY_MS = 100;

/**
 * After each navigation to a new screen, moves focus to its heading and returns the text for the
 * shell's live region, so keyboard and screen reader users know the screen changed. Waits until
 * the route has resolved, so the new screen is on the page. The text is cleared first and set after {@link ANNOUNCE_DELAY_MS}, so two screens with the same title are both announced.
 */
export function useRouteAnnouncement(): string {
  const resolved = useRouterState({
    select: (state) => (state.status === 'idle' ? state.resolvedLocation?.pathname : undefined),
  });
  const previous = useRef<string | undefined>(undefined);
  // The last screen shown before the start route: set only when a person was on one.
  const lastScreen = useRef<string | undefined>(undefined);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (resolved === undefined) return undefined;
    const from = previous.current;
    previous.current = resolved;
    if (from !== undefined && from !== '/') lastScreen.current = from;
    if (!isScreenChange(from, resolved, lastScreen.current)) return undefined;
    const title = focusScreen();
    setMessage('');
    const timer = setTimeout(() => {
      setMessage(title);
    }, ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [resolved]);
  return message;
}
