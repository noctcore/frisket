import { useMatch, useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';

import { isStage, panelOn } from '../stages.ts';

/** The app rail's destinations outside a project. */
export const APP_DESTINATIONS = { home: '/home', settings: '/settings' } as const;
export type AppDestination = keyof typeof APP_DESTINATIONS;

export interface ShellLocation {
  readonly projectId: string | undefined;
  readonly stage: string | undefined;
  readonly panel: string | undefined;
}

/** Which project, stage and panel the shell is showing; all undefined outside a project. */
export function useShellLocation(): ShellLocation {
  const match = useMatch({ from: '/shell/projects/$projectId/$stage', shouldThrow: false });
  return {
    projectId: match?.params.projectId,
    stage: match?.params.stage,
    panel: match?.search.panel,
  };
}

/** Selecting a rail item: an app destination navigates, a panel id updates the search. */
export function useRailNavigation(location: ShellLocation) {
  const navigate = useNavigate();
  const { projectId, stage } = location;
  const openPanel = useCallback(
    (panel: string) => {
      if (projectId === undefined || !isStage(stage)) return;
      void navigate({
        to: '/projects/$projectId/$stage',
        params: { projectId, stage },
        search: { panel: panelOn(stage, panel) },
      });
    },
    [navigate, projectId, stage],
  );
  const openApp = useCallback(
    (id: string) => {
      if (id === 'home' || id === 'settings') void navigate({ to: APP_DESTINATIONS[id] });
    },
    [navigate],
  );
  return { openPanel, openApp };
}
