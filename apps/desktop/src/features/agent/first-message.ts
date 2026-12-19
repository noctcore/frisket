/**
 * A first message waiting for a project's agent panel: Home sets it when a prompt starts a
 * project, the project's first screen takes it once the folder is open. Held in memory only,
 * so a reload never replays an old prompt.
 */
const pending = new Map<string, string>();

export function setFirstMessage(projectId: string, text: string): void {
  pending.set(projectId, text);
}

export function peekFirstMessage(projectId: string): string | null {
  return pending.get(projectId) ?? null;
}

export function clearFirstMessage(projectId: string): void {
  pending.delete(projectId);
}
