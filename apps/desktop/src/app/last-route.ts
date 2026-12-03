import type { ProjectStage } from '@frisket/core';

import { isStage, type PanelId, panelOn } from './stages.ts';

/**
 * Where a project was last left: its stage and the open rail panel. Kept in localStorage, not in
 * settings: it is view state for this machine, losing it costs one click, and writing it on every
 * tab change should not round trip to the sidecar and rewrite settings.json.
 */
export interface ProjectRoute {
  readonly stage: ProjectStage;
  readonly panel: PanelId;
}

const PREFIX = 'frisket:last-route:';

/** The storage it uses, narrowed so tests can pass a map and private windows fail softly. */
export type RouteStorage = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): RouteStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The saved route for a project, or null when there is none or it no longer parses. */
export function readLastRoute(
  projectId: string,
  storage: RouteStorage | null = defaultStorage(),
): ProjectRoute | null {
  let raw: string | null;
  try {
    raw = storage?.getItem(PREFIX + projectId) ?? null;
  } catch {
    return null;
  }
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || !('stage' in value)) return null;
  if (!isStage(value.stage)) return null;
  const panel = 'panel' in value ? value.panel : undefined;
  return { stage: value.stage, panel: panelOn(value.stage, panel) };
}

export function writeLastRoute(
  projectId: string,
  route: ProjectRoute,
  storage: RouteStorage | null = defaultStorage(),
): void {
  try {
    storage?.setItem(PREFIX + projectId, JSON.stringify(route));
  } catch {
    // Storage full or blocked: the last route is a convenience, so dropping it is fine.
  }
}
