import type {
  MethodParams,
  PermissionDecision,
  PermissionMode,
  SessionEvent,
} from '@frisket/contracts';

import { type CommandRequest, isCommentsRequest, type TurnAttachment } from './session-state.ts';
import type { SidecarClient } from './sidecar-client.ts';
import type { SidecarStatus } from './sidecar-status.ts';

export type SessionStartParams = MethodParams<'session.start'>;

/** What a session client reports: an agent event, or a change in the sidecar process. */
export type SessionSignal =
  | { readonly kind: 'session-event'; readonly event: SessionEvent }
  | { readonly kind: 'sidecar-status'; readonly status: SidecarStatus };

/**
 * The session methods of the sidecar, typed by the contracts, plus the session events it pushes.
 * Components reach sessions through this (via the session store), never through the shell.
 */
export class SessionClient {
  private readonly sidecar: SidecarClient;

  constructor(sidecar: SidecarClient) {
    this.sidecar = sidecar;
  }

  /**
   * Open a session; resolves with its id and whether it continues the project's saved agent
   * conversation (the agent remembers the earlier messages).
   */
  async start(params: SessionStartParams): Promise<{ sessionId: string; continued: boolean }> {
    const { sessionId, resumed } = await this.sidecar.request('session.start', params);
    return { sessionId, continued: resumed === true };
  }

  /**
   * Start a turn; resolves with its 1-based turn id once the sidecar accepted it. A command about
   * a selected element carries its context and crop; the sidecar builds the prompt from them.
   */
  async send(
    sessionId: string,
    text: string,
    request?: CommandRequest | null,
    attachments: readonly TurnAttachment[] = [],
  ): Promise<number> {
    // The selection's crop comes first (its `image` number counts from 1), then the pictures.
    const attached = attachments.flatMap(({ image }) => (image === null ? [] : [image]));
    const { turnId } = await this.sidecar.request('session.send', {
      sessionId,
      text,
      ...(request == null
        ? {}
        : isCommentsRequest(request)
          ? {
              comments: request.comments.map(({ comment, selection }) => ({
                comment,
                selection: {
                  ...selection,
                  styles: [...selection.styles],
                  trimmed: [...selection.trimmed],
                },
              })),
            }
          : {
              selection: {
                ...request.selection,
                styles: [...request.selection.styles],
                trimmed: [...request.selection.trimmed],
              },
              ...(request.images.length === 0 ? {} : { images: [...request.images] }),
            }),
      ...(attached.length === 0 || (request != null && isCommentsRequest(request))
        ? {}
        : { images: [...(request?.images ?? []), ...attached] }),
    });
    return turnId;
  }

  async interrupt(sessionId: string): Promise<void> {
    await this.sidecar.request('session.interrupt', { sessionId });
  }

  async replyPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
  ): Promise<void> {
    await this.sidecar.request('session.permission-reply', { sessionId, requestId, decision });
  }

  /** Change which tool calls ask first in an open session, from its next tool call on. */
  async setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void> {
    await this.sidecar.request('session.setPermissionMode', { sessionId, mode });
  }

  /** Change the model of an open session from its next turn; null is the provider's default. */
  async setModel(sessionId: string, model: string | null): Promise<void> {
    await this.sidecar.request('session.setModel', { sessionId, model });
  }

  async close(sessionId: string): Promise<void> {
    await this.sidecar.request('session.close', { sessionId });
  }

  /** Listen for session events and sidecar status changes; returns the unsubscribe. */
  subscribe(listener: (signal: SessionSignal) => void): () => void {
    return this.sidecar.subscribe((message) => {
      if (message.kind === 'status') {
        listener({ kind: 'sidecar-status', status: message.status });
      } else if (message.event.type === 'session.event') {
        listener({ kind: 'session-event', event: message.event.event });
      }
    });
  }
}
