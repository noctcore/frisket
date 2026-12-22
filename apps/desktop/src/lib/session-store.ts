import type { PermissionDecision, PermissionMode } from '@frisket/contracts';

import { nowMs } from './clock.ts';
import { SessionClient, type SessionStartParams } from './session-client.ts';
import {
  canResume,
  type CommandRequest,
  INITIAL_SESSIONS_STATE,
  type SessionAction,
  sessionsReducer,
  type SessionsState,
  type TurnAttachment,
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
  /** Resumes in flight, by the session they continue, so a second call joins the first. */
  private readonly resuming = new Map<string, Promise<string>>();
  /** Conversation starts in flight, by place, so a second prompt joins the first. */
  private readonly starting = new Map<string, Promise<string>>();
  /** Model picks in flight per place, with the model and choice the sidecar last confirmed. */
  private readonly modelBursts = new Map<
    string,
    {
      pending: number;
      confirmed: { model: string | null; choice: string | null };
      /** A later pick skipped the burst (the session closed or was left), so it stays the answer. */
      frozen: boolean;
    }
  >();
  /** Bumped each time the sidecar process goes away, to spot a start that raced a restart. */
  private generation = 0;

  constructor(client: SessionClient) {
    this.client = client;
    this.unsubscribe = client.subscribe((signal) => {
      if (signal.kind === 'session-event') {
        this.dispatch({ type: 'session-event', event: signal.event, receivedAt: nowMs() });
        return;
      }
      if (signal.status.state !== 'ready') this.generation += 1;
      this.dispatch({ type: 'sidecar-status', status: signal.status });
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
    return this.open(params);
  }

  /**
   * Send a prompt; resolves with the turn id. A refused prompt shows on the session as
   * `sendError` and also rejects, so the caller can keep the draft.
   */
  async send(
    sessionId: string,
    text: string,
    request?: CommandRequest | null,
    attachments: readonly TurnAttachment[] = [],
  ): Promise<number> {
    this.dispatch({ type: 'send-requested', sessionId });
    try {
      const turnId = await this.client.send(sessionId, text, request, attachments);
      this.dispatch({
        type: 'send-accepted',
        sessionId,
        turnId,
        text,
        request: request ?? null,
        attachments,
      });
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

  /** Answer a permission request. Its resolved event then records the answer on the turn. */
  replyPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
  ): Promise<void> {
    return this.client.replyPermission(sessionId, requestId, decision);
  }

  /** Close a session. It shows as closed even when the sidecar no longer knew it. */
  async close(sessionId: string): Promise<void> {
    try {
      await this.client.close(sessionId);
    } finally {
      this.dispatch({ type: 'session-closed', sessionId });
    }
  }

  /** Remember `sessionId` as the newest session of the conversation at `key`; null forgets it. */
  setConversation(key: string, sessionId: string | null): void {
    this.dispatch({ type: 'conversation-set', key, sessionId });
  }

  /**
   * Choose the model of the chat at `key`: the next conversation starts with it, and an open
   * session switches to it from its next turn (a running turn keeps its model). The picker shows
   * the choice at once. The sidecar takes the picks in the order they were sent, so what the
   * session really runs is the last accepted one: the first pick of a burst remembers what was
   * confirmed before it, every accepted pick moves that mark, and once no pick is in flight any
   * more the choice and the session's model are set to the mark. A refused pick therefore never
   * undoes a later accepted one, and a burst that is all refused ends on the confirmed model.
   * The error of a refused pick reaches its caller. A closed session only takes the model as its
   * resume params.
   */
  async chooseModel(key: string, model: string): Promise<void> {
    const sessionId = this.state.conversations[key];
    const session = sessionId === undefined ? undefined : this.state.sessions[sessionId];
    const open = session !== undefined && session.status !== 'closed';
    const burst = this.modelBursts.get(key) ?? {
      pending: 0,
      frozen: false,
      confirmed: {
        model: session?.startParams.model ?? null,
        choice: this.state.modelChoices[key] ?? null,
      },
    };
    if (session !== undefined) {
      this.dispatch({ type: 'session-model-set', sessionId: session.sessionId, model });
    }
    this.dispatch({ type: 'model-chosen', key, model });
    if (!open) {
      // A pick that skips the burst is newer than every pick still in flight: it is the mark the
      // burst settles on, and no earlier pick that is accepted late may move it back.
      const earlier = this.modelBursts.get(key);
      if (earlier !== undefined) {
        earlier.confirmed = { model, choice: model };
        earlier.frozen = true;
      }
      return;
    }
    burst.pending += 1;
    this.modelBursts.set(key, burst);
    try {
      await this.client.setModel(session.sessionId, model);
      if (!burst.frozen) burst.confirmed = { model, choice: model };
    } finally {
      burst.pending -= 1;
      if (burst.pending === 0) {
        this.modelBursts.delete(key);
        // Not on a session the place has left (New chat): its model is no longer on screen.
        if (this.state.conversations[key] === session.sessionId) {
          this.dispatch({
            type: 'session-model-set',
            sessionId: session.sessionId,
            model: burst.confirmed.model,
          });
        }
        this.dispatch({ type: 'model-chosen', key, model: burst.confirmed.choice });
      }
    }
  }

  /**
   * A model chosen while the session was starting never reached it: send it now, so the chip and
   * the session agree. A refusal leaves the session on the model it started with, which the chip
   * then shows (it reads the session's own model).
   */
  private async sendChosenModel(key: string, sessionId: string): Promise<void> {
    const chosen = this.state.modelChoices[key];
    const started = this.state.sessions[sessionId]?.startParams.model;
    if (chosen === undefined || chosen === started) return;
    try {
      await this.client.setModel(sessionId, chosen);
      this.dispatch({ type: 'session-model-set', sessionId, model: chosen });
    } catch {
      // The session keeps the model it started with.
    }
  }

  /**
   * Choose the permission mode of the chat at `key`. An open session switches first (from its
   * next tool call); the choice is kept only once it did, so a refused switch shows nothing new.
   * Null forgets the choice, so the next chat starts in the settings' default.
   */
  async chooseMode(key: string, mode: PermissionMode | null): Promise<void> {
    const sessionId = this.state.conversations[key];
    const session = sessionId === undefined ? undefined : this.state.sessions[sessionId];
    if (mode !== null && session !== undefined && session.status !== 'closed') {
      await this.client.setPermissionMode(session.sessionId, mode);
    }
    this.dispatch({ type: 'mode-chosen', key, mode });
  }

  /**
   * A mode chosen while the session was starting never reached it: send it now, so the chip and
   * the session agree. When the session refuses, the choice is dropped and the chip shows the mode
   * the session really runs in.
   */
  private async sendChosenMode(key: string, sessionId: string): Promise<void> {
    const chosen = this.state.modeChoices[key];
    const started = this.state.sessions[sessionId]?.startParams.permissionMode;
    if (chosen === undefined || chosen === started) return;
    try {
      await this.client.setPermissionMode(sessionId, chosen);
    } catch {
      this.dispatch({ type: 'mode-chosen', key, mode: null });
    }
  }

  /** New chat for the conversation at `key`: hide what was stored and start a new one next. */
  startOver(key: string): void {
    this.dispatch({ type: 'started-over', key });
  }

  /**
   * Run `begin` (a start or a resume) for the conversation at `key` and point it at the new
   * session. While it is on its way the place shows as starting, and a second call joins it
   * instead of starting another session in the same place.
   */
  startConversation(key: string, begin: () => Promise<string>, prompt?: string): Promise<string> {
    const inFlight = this.starting.get(key);
    if (inFlight !== undefined) return inFlight;
    this.dispatch({ type: 'start-pending', key, pending: true });
    // `begin` runs inside the promise, so a synchronous throw settles the start like a rejection.
    const started = Promise.resolve()
      .then(begin)
      .then(
        async (sessionId) => {
          this.dispatch({ type: 'conversation-set', key, sessionId });
          await this.sendChosenMode(key, sessionId);
          await this.sendChosenModel(key, sessionId);
          return sessionId;
        },
        (error: unknown) => {
          this.dispatch({
            type: 'start-failed',
            key,
            message: messageOf(error),
            prompt: prompt ?? null,
          });
          throw error;
        },
      )
      .finally(() => {
        this.starting.delete(key);
        this.dispatch({ type: 'start-pending', key, pending: false });
      });
    this.starting.set(key, started);
    return started;
  }

  /** Hand the prompt of a place's failed start back (once); the reason stays shown. */
  takeStartPrompt(key: string): string | null {
    const prompt = this.state.startFailures[key]?.prompt ?? null;
    if (prompt !== null) this.dispatch({ type: 'start-prompt-taken', key });
    return prompt;
  }

  /** Forget a place's failed start. */
  clearStartFailure(key: string): void {
    this.dispatch({ type: 'start-failure-cleared', key });
  }

  /**
   * Start a session lost in a sidecar restart again, with the same provider, folder and model.
   * In a project the agent continues its saved session; without one it starts fresh.
   */
  resume(sessionId: string): Promise<string> {
    const inFlight = this.resuming.get(sessionId);
    if (inFlight !== undefined) return inFlight;
    const session = this.state.sessions[sessionId];
    if (session === undefined || !canResume(session)) {
      return Promise.reject(new Error(`session ${sessionId} cannot be resumed`));
    }
    // A restart continues the conversation: a "new chat" asked for the first start is not repeated.
    const params = { ...session.startParams };
    delete params.fresh;
    // The chat keeps the mode its composer chose after the first start.
    const mode = this.state.modeChoices[params.cwd];
    if (mode !== undefined) params.permissionMode = mode;
    const resumed = this.open(params, sessionId).finally(() => {
      this.resuming.delete(sessionId);
    });
    this.resuming.set(sessionId, resumed);
    return resumed;
  }

  /**
   * Start a session and add it. When the sidecar restarted while the start was on its way, the
   * new session lived on the old process, so it is added as lost and can be started again.
   */
  private async open(params: SessionStartParams, resumedFrom?: string): Promise<string> {
    const generation = this.generation;
    const { sessionId, continued } = await this.client.start(params);
    this.dispatch({
      type: 'session-opened',
      sessionId,
      startParams: params,
      continued,
      ...(resumedFrom === undefined ? {} : { resumedFrom }),
    });
    if (this.generation !== generation) this.dispatch({ type: 'session-lost', sessionId });
    return sessionId;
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
