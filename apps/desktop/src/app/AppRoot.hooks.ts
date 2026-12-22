import { useRouterState } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';

import { guardFileDrops } from './file-drop-guard.ts';
import { focusScreen, isScreenChange } from './route-focus.ts';

/** The gap between clearing the live region and setting it, so a screen reader sees a change. */
export const ANNOUNCE_DELAY_MS = 100;

/**
 * After each navigation to a new screen, moves focus to its heading and returns the text for the
 * shell's live region, so keyboard and screen reader users know the screen changed. Waits until
 * the route has resolved, so the new screen is on the page. The text is cleared
 * first and set after {@link ANNOUNCE_DELAY_MS}, so two screens with the same title are both
 * announced.
 */
export function useRouteAnnouncement(): string {
  const resolved = useRouterState({
    select: (state) => (state.status === 'idle' ? state.resolvedLocation?.pathname : undefined),
  });
  const previous = useRef<string | undefined>(undefined);
  // The last screen shown before the start route: set only when a person was on one.
  const lastScreen = useRef<string | undefined>(undefined);
  const [message, setMessage] = useState('');
  // Kept across renders: a search-only navigation right after landing passes through a pending
  // router state and must not cancel the announcement that is waiting.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  useEffect(() => {
    if (resolved === undefined) return undefined;
    const from = previous.current;
    previous.current = resolved;
    if (from !== undefined && from !== '/') lastScreen.current = from;
    if (!isScreenChange(from, resolved, lastScreen.current)) return undefined;
    const title = focusScreen();
    clearTimeout(timer.current);
    setMessage('');
    timer.current = setTimeout(() => {
      setMessage(title);
    }, ANNOUNCE_DELAY_MS);
    return undefined;
  }, [resolved]);
  return message;
}

/** For the life of the app, a dragged file never opens in the window (see `guardFileDrops`). */
export function useFileDropGuard(): void {
  useEffect(() => guardFileDrops(), []);
}
