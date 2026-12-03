import { useEffect } from 'react';

import { type ProjectRoute, writeLastRoute } from '../last-route.ts';

/** Remembers where this project was left, so opening it again lands on the same stage and panel. */
export function useRememberRoute(projectId: string, route: ProjectRoute): void {
  const { stage, panel } = route;
  useEffect(() => {
    writeLastRoute(projectId, { stage, panel });
  }, [projectId, stage, panel]);
}
