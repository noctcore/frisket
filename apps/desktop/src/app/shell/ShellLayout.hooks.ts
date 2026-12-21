import { useMatch, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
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

/** Shown in the top bar while the project's name is unknown: never its id. */
export const PROJECT_FALLBACK_NAME = 'Project';

/**
 * The name to show for a project: the neutral label until the project list answers, and again if
 * it fails or does not list the project. Asks again whenever the project changes, since the shell
 * outlives a project created from Home. A rename made while the project is open shows on the
 * next change of project: nothing in the app renames a project yet, and no request is added per
 * render to chase one.
 */
export function useProjectName(client: SidecarClient, projectId: string | undefined): string {
  const [known, setKnown] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if (projectId === undefined) return;
    let live = true;
    client
      .request('projects.list', {})
      .then(({ projects }) => {
        const name = projects.find((entry) => entry.id === projectId)?.name;
        if (live && name !== undefined) setKnown({ id: projectId, name });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, projectId]);
  return known !== null && known.id === projectId ? known.name : PROJECT_FALLBACK_NAME;
}
