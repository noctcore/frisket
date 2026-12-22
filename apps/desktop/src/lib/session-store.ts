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
  type SessionView,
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
  /**
   * The model picks in flight on a session: what the sidecar last accepted for it (from its start
   * params, then the highest-numbered accepted pick) and how many picks wait for an answer. It
   * lives only while a pick is in flight, so a pick made on a closed session is never stale.
   */
  private readonly modelRecords = new Map<
    string,
    {
      confirmed: string | null;
      confirmedSeq: number;
      inFlight: number;
      /** The place's choice before the first pick in flight, for a burst that is all refused. */
      choiceBefore: string | null;
    }
  >();
  /** The latest model pick per place: its number, the session it went to and the choice before it. */
  private readonly latestPicks = new Map<
    string,
    { seq: number; sessionId: string | null; previous: string | null }
  >();
  /** The last pick number taken; every pick, anywhere, takes the next one. */
  private pickCounter = 0;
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
   * the pick at once. Every pick takes the next number. Each session keeps the model the sidecar
   * last accepted for it: an accepted pick sets it only if its number is higher than the one that
   * set it, a refused pick changes nothing, and once no pick is in flight on the session its model
   * is its own accepted one, never another session's. The place's choice is its latest pick; a
   * refusal of that pick rolls it back to the session's accepted model, or to the choice before
   * the picks when none was accepted (the session on screen, or with none on screen the one the
   * pick went to); a refusal of an older pick does not touch it. The
   * error of a refused pick reaches its caller. A closed session only takes the model as its
   * resume params.
   */
  async chooseModel(key: string, model: string): Promise<void> {
    const sessionId = this.state.conversations[key];
    const session = sessionId === undefined ? undefined : this.state.sessions[sessionId];
    const seq = (this.pickCounter += 1);
    const previous = this.state.modelChoices[key] ?? null;
    const open = session !== undefined && session.status !== 'closed';
    this.latestPicks.set(key, { seq, sessionId: open ? session.sessionId : null, previous });
    this.dispatch({ type: 'model-chosen', key, model });
    if (!open) {
      if (session !== undefined) this.recordForResume(session.sessionId, model, seq);
      return;
    }
    await this.setSessionModel(key, session, model, seq);
  }

  /** A closed session takes pick `seq` as its resume params; a pick still in flight on it is older. */
  private recordForResume(sessionId: string, model: string, seq: number): void {
    this.dispatch({ type: 'session-model-set', sessionId, model });
    const record = this.modelRecords.get(sessionId);
    if (record === undefined) return;
    record.confirmed = model;
    record.confirmedSeq = seq;
  }

  /**
   * Send pick number `seq` to the open `session` of the place at `key` and settle it by the rules
   * of `chooseModel`.
   */
  private async setSessionModel(
    key: string,
    session: SessionView,
    model: string,
    seq: number,
  ): Promise<void> {
    const id = session.sessionId;
    const record = this.modelRecords.get(id) ?? {
      confirmed: session.startParams.model ?? null,
      confirmedSeq: 0,
      inFlight: 0,
      choiceBefore: this.latestPicks.get(key)?.previous ?? null,
    };
    this.modelRecords.set(id, record);
    record.inFlight += 1;
    this.dispatch({ type: 'session-model-set', sessionId: id, model });
    try {
      await this.client.setModel(id, model);
      if (seq > record.confirmedSeq) {
        record.confirmed = model;
        record.confirmedSeq = seq;
      }
    } finally {
      record.inFlight -= 1;
      if (record.inFlight === 0) {
        this.modelRecords.delete(id);
        this.dispatch({ type: 'session-model-set', sessionId: id, model: record.confirmed });
        this.settleChoice(key, id, record);
      }
    }
  }

  /**
   * Session `id` has no pick in flight any more. When the place's latest pick went to it and it is
   * the session on screen, or no session is on screen and that pick was refused, the choice is the
   * session's accepted model (the pick itself when it was accepted), or the choice before the
   * picks when none was accepted.
   */
  private settleChoice(
    key: string,
    id: string,
    record: { confirmed: string | null; confirmedSeq: number; choiceBefore: string | null },
  ): void {
    const latest = this.latestPicks.get(key);
    if (latest?.sessionId !== id) return;
    const onScreen = this.state.conversations[key];
    if (onScreen !== id && (onScreen !== undefined || record.confirmedSeq === latest.seq)) return;
    // Nothing accepted (number 0) means the session still runs its start model: the choice is
    // what it was before the picks.
    const model = record.confirmedSeq === 0 ? record.choiceBefore : record.confirmed;
    this.dispatch({ type: 'model-chosen', key, model });
  }

  /**
   * A model chosen while the session was starting never reached it: send it now, so the chip and
   * the session agree. A refusal leaves the session on the model it started with, which the chip
   * then shows (it reads the session's own model). A session that is already closed (lost in a
   * restart) takes it as its resume params instead.
   */
  private async sendChosenModel(key: string, sessionId: string): Promise<void> {
    const chosen = this.state.modelChoices[key];
    const session = this.state.sessions[sessionId];
    if (chosen === undefined || session === undefined || chosen === session.startParams.model) {
      return;
    }
    const seq = (this.pickCounter += 1);
    if (session.status === 'closed') {
      this.latestPicks.set(key, { seq, sessionId: null, previous: null });
      this.recordForResume(sessionId, chosen, seq);
      return;
    }
    // Numbered when it is sent, so every pick made after it is newer.
    this.latestPicks.set(key, { seq, sessionId, previous: session.startParams.model ?? null });
    try {
      await this.setSessionModel(key, session, chosen, seq);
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
