import type { GrantKind } from '@frisket/contracts';
import { invoke, isTauri } from '@tauri-apps/api/core';

/** A path the person picked in a native dialog, and the grant that lets the sidecar use it once. */
export interface PickedGrant {
  readonly grantId: string;
  /** For display only: the sidecar takes the grant, never this path. */
  readonly path: string;
  readonly expiresAt: string;
}

const COMMANDS: Record<GrantKind, string> = {
  'project-location': 'pick_project_location',
  'projects-folder': 'pick_projects_folder',
  'claude-cli': 'pick_claude_cli',
};

function isPickedGrant(value: unknown): value is PickedGrant {
  if (typeof value !== 'object' || value === null) return false;
  const { grantId, path, expiresAt } = value as Record<string, unknown>;
  return typeof grantId === 'string' && typeof path === 'string' && typeof expiresAt === 'string';
}

function messageOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }
  return String(error);
}

/**
 * Opens the shell's native dialog for `kind` and returns the grant for the pick, or null when the
 * person cancelled. The webview can never name a folder or a program for the sidecar itself:
 * methods that take a picked path accept only the grant id. Needs the desktop app; the browser
 * dev page has no native dialogs.
 */
export async function pickGrant(kind: GrantKind): Promise<PickedGrant | null> {
  if (!isTauri()) throw new Error('Choosing a file needs the desktop app.');
  let picked: unknown;
  try {
    picked = await invoke<unknown>(COMMANDS[kind]);
  } catch (error) {
    throw new Error(messageOf(error), { cause: error });
  }
  if (picked === null) return null;
  if (!isPickedGrant(picked)) throw new Error('The shell sent an unexpected answer.');
  return picked;
}
