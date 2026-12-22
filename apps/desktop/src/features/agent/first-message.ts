import type { Attachment } from '../attachments/Attachments.hooks.ts';

/**
 * A first message waiting for a project's agent panel: Home sets it when a prompt starts a
 * project, the project's first screen takes it once the folder is open. Held in memory only,
 * so a reload never replays an old prompt. If `projects.open` fails the message stays here and
 * is sent on a later successful open of the same project in this app run; a message the agent
 * refuses is put back so the panel can retry it.
 */
const pending = new Map<string, string>();
/** The model picked on Home for a project's first session, held beside its first message. */
const pendingModel = new Map<string, string>();
/**
 * The pictures attached on Home, held beside the first message. They live in memory only (never
 * in the project folder) and go with that one turn; the turn's few full images are the limit.
 */
const pendingImages = new Map<string, readonly Attachment[]>();

export function setFirstMessage(
  projectId: string,
  text: string,
  model?: string | null,
  images: readonly Attachment[] = [],
): void {
  pending.set(projectId, text);
  if (model === undefined || model === null) pendingModel.delete(projectId);
  else pendingModel.set(projectId, model);
  if (images.length === 0) pendingImages.delete(projectId);
  else pendingImages.set(projectId, images);
}

export function peekFirstImages(projectId: string): readonly Attachment[] {
  return pendingImages.get(projectId) ?? [];
}

export function peekFirstModel(projectId: string): string | null {
  return pendingModel.get(projectId) ?? null;
}

export function peekFirstMessage(projectId: string): string | null {
  return pending.get(projectId) ?? null;
}

export function clearFirstMessage(projectId: string): void {
  pending.delete(projectId);
  pendingModel.delete(projectId);
  pendingImages.delete(projectId);
}
