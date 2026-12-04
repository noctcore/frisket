import { Outlet } from '@tanstack/react-router';

import { useRouteAnnouncement } from './AppRoot.hooks.ts';

/**
 * Every screen, plus the one polite live region that names a screen after navigation. It is not
 * the toast region: toasts move into dialogs and carry their own messages.
 */
export function AppRoot() {
  const announcement = useRouteAnnouncement();
  return (
    <>
      <Outlet />
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid="route-announcer">
        {announcement}
      </p>
    </>
  );
}
