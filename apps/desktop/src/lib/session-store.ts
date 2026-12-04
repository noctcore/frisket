import { SessionClient, type SessionStartParams } from './session-client.ts';
import {
  canResume,
  INITIAL_SESSIONS_STATE,
  type SessionAction,
  sessionsReducer,
  type SessionsState,
} from './session-state.ts';
import type { SidecarClient } from './sidecar-client.ts';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The UI's sessions, shared by every component through one instance per sidecar client. It
 * sends the session requests, folds the pushed session events into turns and closes every
 * live session when the sidecar restarts. Framework free, so it is testable without a DOM;
 * `useSessions` adapts it to React.
 */
export class SessionStore {
  private readonly client: SessionClient;
  private state: SessionsState = INITIAL_SESSIONS_STATE;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: () => void;

  constructor(client: SessionClient) {
    this.client = client;
    this.unsubscribe = client.subscribe((signal) => {
      this.dispatch(
        signal.kind === 'session-event'
          ? { type: 'session-event', event: signal.event }
          : { type: 'sidecar-status', status: signal.status },
      );
    });
  }

  readonly getSnapshot = (): SessionsState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Open a session; resolves with its id. Rejects with the sidecar's error. */
  async start(params: SessionStartParams): Promise<string> {
    const sessionId = await this.client.start(params);
    this.dispatch({ type: 'session-opened', sessionId, startParams: params });
    return sessionId;
  }

  /**
   * Send a prompt; resolves with the turn id. A refused prompt shows on the session as
   * `sendError` and also rejects, so the caller can keep the draft.
   */
  async send(sessionId: string, text: string): Promise<number> {
    this.dispatch({ type: 'send-requested', sessionId });
    try {
      const turnId = await this.client.send(sessionId, text);
      this.dispatch({ type: 'send-accepted', sessionId, turnId, text });
      return turnId;
    } catch (error) {
      this.dispatch({ type: 'send-failed', sessionId, message: messageOf(error) });
      throw error;
    }
  }

  /** Ask the running turn to stop. It ends with its own done or error event. */
  interrupt(sessionId: string): Promise<void> {
    return this.client.interrupt(sessionId);
  }

  /** Close a session. It shows as closed even when the sidecar no longer knew it. */
  async close(sessionId: string): Promise<void> {
    try {
      await this.client.close(sessionId);
    } finally {
      this.dispatch({ type: 'session-closed', sessionId });
    }
  }

  /**
   * Start a session lost in a sidecar restart again, with the same provider, folder and model.
   * The agent starts fresh: the contract has no way to hand it the old conversation yet.
   */
  async resume(sessionId: string): Promise<string> {
    const session = this.state.sessions[sessionId];
    if (session === undefined || !canResume(session)) {
      throw new Error(`session ${sessionId} cannot be resumed`);
    }
    const next = await this.client.start(session.startParams);
    this.dispatch({
      type: 'session-opened',
      sessionId: next,
      startParams: session.startParams,
      resumedFrom: sessionId,
    });
    return next;
  }

  /** Stop listening to the sidecar. */
  dispose(): void {
    this.unsubscribe();
    this.listeners.clear();
  }

  private dispatch(action: SessionAction): void {
    const next = sessionsReducer(this.state, action);
    if (next === this.state) return;
    this.state = next;
    for (const listener of this.listeners) listener();
  }
}

const stores = new WeakMap<SidecarClient, SessionStore>();

/** The one session store for `client`. */
export function sessionStoreFor(client: SidecarClient): SessionStore {
  let store = stores.get(client);
  if (store === undefined) {
    store = new SessionStore(new SessionClient(client));
    stores.set(client, store);
  }
  return store;
}
