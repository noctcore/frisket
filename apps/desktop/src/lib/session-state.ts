import type {
  FileEditOperation,
  PermissionGrantScope,
  PermissionMode,
  PermissionOutcome,
  PermissionPreview,
  ProviderErrorCode,
  SessionEvent,
  SessionEventOf,
  TurnImage,
} from '@frisket/contracts';
import type { CommentRequest, SelectionContext } from '@frisket/core';

import type { SessionStartParams } from './session-client.ts';
import type { SidecarStatus } from './sidecar-status.ts';

/** A tool call in a turn, with its result once the tool answered. */
export interface ToolBlock {
  readonly kind: 'tool';
  readonly toolUseId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly result: { readonly isError: boolean; readonly content: string } | null;
}

/** Consecutive text chunks of a turn, joined. */
export interface TextBlock {
  readonly kind: 'text';
  readonly text: string;
}

/** Where a permission request is: waiting for the person, or how it ended. */
export type PermissionStatus = 'open' | PermissionOutcome;

/**
 * A tool call the agent asked to make, in the order it asked, with how it ended: the transcript
 * keeps every answer and every timeout.
 */
export interface PermissionBlock {
  readonly kind: 'permission';
  readonly requestId: string;
  readonly toolName: string;
  readonly inputSummary: string;
  readonly projectPath: string;
  readonly preview: PermissionPreview | null;
  /** The input summary's length before it was cut; null when it was not cut. */
  readonly inputSummaryFullLength: number | null;
  /** What `allow-session` would cover. */
  readonly grantScope: PermissionGrantScope;
  /** False when the provider will not keep a session approval for this call. */
  readonly canAllowSession: boolean;
  /**
   * True when the request arrived while the session ran here, so it can still be answered. A
   * request replayed from a stored transcript is not live: it shows as unanswered, never as a
   * card that waits for an answer.
   */
  readonly live: boolean;
  /** How long the request waits before it is denied; null when the provider did not say. */
  readonly timeoutMs: number | null;
  /** When the request is denied unless answered (epoch ms, the UI's clock); null when unknown. */
  readonly deadline: number | null;
  readonly status: PermissionStatus;
}

export type TurnBlock = TextBlock | ToolBlock | PermissionBlock;

export interface FileEdit {
  readonly toolUseId: string;
  readonly path: string;
  readonly operation: FileEditOperation;
}

export type TurnUsage = Omit<SessionEventOf<'usage'>, 'type' | 'sessionId' | 'turnId'>;

/**
 * Where a turn is. `running` is the only state that shows progress; `cut-off` is a turn that
 * was running when its session ended (closed, or lost in a sidecar restart) without a done or
 * error, so nothing keeps spinning.
 */
export type TurnStatus =
  'running' | 'completed' | 'interrupted' | 'max-turns' | 'failed' | 'cut-off';

/** A command about a selected element: its context, and the images sent with it. */
export interface SelectionRequest {
  readonly selection: SelectionContext;
  /**
   * Kept in memory only while the turn runs or after it failed, so Try again can send the crop
   * again; a turn that ended and a stored turn have none.
   */
  readonly images: readonly TurnImage[];
}

/** Comments sent together (Send to agent): each comment with its element. They carry no crop. */
export interface CommentsRequest {
  readonly comments: readonly CommentRequest[];
  readonly images: readonly TurnImage[];
}

/** What a request from Design carries besides its text: a selection, or comments. */
export type CommandRequest = SelectionRequest | CommentsRequest;

/** True for a Send to agent of comments. */
export const isCommentsRequest = (request: CommandRequest): request is CommentsRequest =>
  'comments' in request;

/**
 * A picture the person attached to a message. The small preview stays with the turn for the
 * transcript; the full image is kept only while the turn runs or after it failed (so Try again
 * can send it again) and is let go when the turn ends, so a long chat holds no pictures.
 */
export interface TurnAttachment {
  readonly name: string;
  readonly thumbnail: string;
  readonly image: TurnImage | null;
}

export interface Turn {
  readonly turnId: number;
  /** What the user sent, when this store sent it. */
  readonly prompt: string | null;
  /** The selected element a command from the inspector was about, shown as a chip. */
  readonly request: CommandRequest | null;
  /** The pictures attached to the message. */
  readonly attachments: readonly TurnAttachment[];
  readonly model: string | null;
  readonly status: TurnStatus;
  /** Text and tool calls in the order they happened. */
  readonly blocks: readonly TurnBlock[];
  readonly fileEdits: readonly FileEdit[];
  readonly usage: TurnUsage | null;
  readonly error: {
    readonly code: ProviderErrorCode;
    readonly message: string;
    readonly retryable: boolean;
  } | null;
  /** The provider's final text for a finished turn. */
  readonly result: string | null;
  readonly durationMs: number | null;
}

/**
 * `sending` is a prompt sent but not yet accepted; `running` has a turn in progress. A closed
 * session says who closed it: the user, or a sidecar restart that took its process away.
 */
export type SessionStatus = 'idle' | 'sending' | 'running' | 'closed';

export interface SessionView {
  readonly sessionId: string;
  readonly providerId: string;
  readonly startParams: SessionStartParams;
  readonly status: SessionStatus;
  readonly closedBy: 'user' | 'sidecar-restart' | null;
  readonly turns: readonly Turn[];
  /** Why the last prompt was refused, until the next one is sent. */
  readonly sendError: string | null;
  /** The agent continues the project's saved conversation, so it remembers the earlier messages. */
  readonly continued: boolean;
  /** The session this one continues after a sidecar restart. */
  readonly resumedFrom: string | null;
  /** The session that continues this one. */
  readonly resumedBy: string | null;
}

export interface SessionsState {
  /** The sidecar process as the shell last reported it; null before the first report. */
  readonly sidecar: SidecarStatus | null;
  readonly sessions: Readonly<Record<string, SessionView>>;
  /** Session ids, oldest first. */
  readonly order: readonly string[];
  /**
   * The newest session of each place's conversation, keyed by the place (the agent panel uses
   * the project folder), so a conversation survives leaving its screen and is found on return.
   */
  readonly conversations: Readonly<Record<string, string>>;
  /**
   * The places with a session start still in flight, so a panel that comes back mid-start shows
   * it as sending and a second prompt joins it instead of starting another session.
   */
  readonly pendingStarts: Readonly<Record<string, true>>;
  /**
   * Why the last start for a place failed and the prompt that started it (null once handed back
   * to a composer), kept per place so the panel showing that place, not the one that was open
   * when it failed, reports it. Cleared by the next start for the place.
   */
  readonly startFailures: Readonly<Record<string, StartFailure>>;
  /**
   * The places where the person pressed New chat: the stored conversation stays hidden and the
   * next session there starts a new conversation instead of continuing the saved one.
   */
  readonly startedOver: Readonly<Record<string, true>>;
  /**
   * The model chosen for each place's next conversation, so the agent panel and the inspector's
   * command field start it the same way.
   */
  readonly modelChoices: Readonly<Record<string, string>>;
  /**
   * The permission mode chosen in the composer for each place's chat. It holds for the chat's
   * sessions (a restart resumes with it) until New chat, which goes back to the settings' default.
   */
  readonly modeChoices: Readonly<Record<string, PermissionMode>>;
}

export interface StartFailure {
  readonly message: string;
  readonly prompt: string | null;
}

export type SessionAction =
  | {
      readonly type: 'session-opened';
      readonly sessionId: string;
      readonly startParams: SessionStartParams;
      readonly continued?: boolean;
      readonly resumedFrom?: string;
    }
  | { readonly type: 'send-requested'; readonly sessionId: string }
  | {
      readonly type: 'send-accepted';
      readonly sessionId: string;
      readonly turnId: number;
      readonly text: string;
      readonly request?: CommandRequest | null;
      readonly attachments?: readonly TurnAttachment[];
    }
  | { readonly type: 'send-failed'; readonly sessionId: string; readonly message: string }
  | {
      readonly type: 'session-event';
      readonly event: SessionEvent;
      /** When the UI got the event (epoch ms), to place a permission request's deadline. */
      readonly receivedAt?: number;
    }
  | { readonly type: 'session-closed'; readonly sessionId: string }
  /** A session that opened on a sidecar process that has since restarted. */
  | { readonly type: 'session-lost'; readonly sessionId: string }
  | { readonly type: 'sidecar-status'; readonly status: SidecarStatus }
  /** Point a place's conversation at a session, or forget it with null. */
  | { readonly type: 'conversation-set'; readonly key: string; readonly sessionId: string | null }
  /** A session start for a place went out, or came back (settled). */
  | { readonly type: 'start-pending'; readonly key: string; readonly pending: boolean }
  /** A start for a place failed; `prompt` is what the person asked, to hand back. */
  | {
      readonly type: 'start-failed';
      readonly key: string;
      readonly message: string;
      readonly prompt: string | null;
    }
  /** The failed start's prompt went back to a composer; the reason stays. */
  | { readonly type: 'start-prompt-taken'; readonly key: string }
  /** Forget a place's failed start. */
  | { readonly type: 'start-failure-cleared'; readonly key: string }
  /** New chat was pressed for a place. */
  | { readonly type: 'started-over'; readonly key: string }
  /**
   * A session's model changed (the composer's picker): from its next turn on, and in the params a
   * restarted session resumes with.
   */
  | {
      readonly type: 'session-model-set';
      readonly sessionId: string;
      /** Null forgets the model, so the session is back on the provider's default. */
      readonly model: string | null;
    }
  /** The model chosen for a place's next conversation. */
  | { readonly type: 'model-chosen'; readonly key: string; readonly model: string | null }
  /** The permission mode chosen for a place's chat; null forgets it (New chat). */
  | { readonly type: 'mode-chosen'; readonly key: string; readonly mode: PermissionMode | null };

export const INITIAL_SESSIONS_STATE: SessionsState = {
  sidecar: null,
  sessions: {},
  order: [],
  conversations: {},
  pendingStarts: {},
  startFailures: {},
  startedOver: {},
  modelChoices: {},
  modeChoices: {},
};

/** True when a closed session can be started again with the same settings. */
export function canResume(session: SessionView): boolean {
  return (
    session.status === 'closed' &&
    session.closedBy === 'sidecar-restart' &&
    session.resumedBy === null
  );
}

function newTurn(turnId: number): Turn {
  return {
    turnId,
    prompt: null,
    request: null,
    attachments: [],
    model: null,
    status: 'running',
    blocks: [],
    fileEdits: [],
    usage: null,
    error: null,
    result: null,
    durationMs: null,
  };
}

function appendText(blocks: readonly TurnBlock[], text: string): readonly TurnBlock[] {
  const last = blocks.at(-1);
  if (last?.kind === 'text')
    return [...blocks.slice(0, -1), { kind: 'text', text: last.text + text }];
  return [...blocks, { kind: 'text', text }];
}

function withToolResult(
  blocks: readonly TurnBlock[],
  event: SessionEventOf<'tool-result'>,
): readonly TurnBlock[] {
  return blocks.map((block) =>
    block.kind === 'tool' && block.toolUseId === event.toolUseId
      ? { ...block, result: { isError: event.isError, content: event.content } }
      : block,
  );
}

function permissionBlock(
  event: SessionEventOf<'permission-request'>,
  receivedAt: number | undefined,
): PermissionBlock {
  const timeoutMs = event.timeoutMs ?? null;
  return {
    kind: 'permission',
    requestId: event.requestId,
    toolName: event.toolName,
    inputSummary: event.inputSummary,
    projectPath: event.projectPath,
    preview: event.preview ?? null,
    inputSummaryFullLength: event.inputSummaryFullLength ?? null,
    grantScope: event.grantScope ?? 'tool',
    canAllowSession: event.canAllowSession ?? true,
    live: receivedAt !== undefined,
    timeoutMs,
    deadline: timeoutMs === null || receivedAt === undefined ? null : receivedAt + timeoutMs,
    status: 'open',
  };
}

/** Set how open permission requests ended; `requestId` null means every open one. */
function settlePermissions(
  blocks: readonly TurnBlock[],
  requestId: string | null,
  status: PermissionOutcome,
): readonly TurnBlock[] {
  return blocks.map((block) =>
    block.kind === 'permission' &&
    block.status === 'open' &&
    (requestId === null || block.requestId === requestId)
      ? { ...block, status }
      : block,
  );
}

/** A turn that ends with a request still open: it timed out, or the turn ended under it. */
function closeOpenRequests(turn: Turn, outcome: PermissionOutcome): Turn {
  return { ...turn, blocks: settlePermissions(turn.blocks, null, outcome) };
}

/**
 * Fold one event into its turn. A turn that has ended takes nothing more: an error after done
 * does not flip it, late text does not append. A permission request becomes a block where it
 * was asked, and its resolved event records the answer on it.
 */
function foldTurn(turn: Turn, event: SessionEvent, receivedAt?: number): Turn {
  if (turn.status !== 'running') return turn;
  switch (event.type) {
    case 'started':
      return { ...turn, model: event.model ?? turn.model };
    case 'text':
      return { ...turn, blocks: appendText(turn.blocks, event.text) };
    case 'tool-use':
      return {
        ...turn,
        blocks: [
          ...turn.blocks,
          {
            kind: 'tool',
            toolUseId: event.toolUseId,
            toolName: event.toolName,
            input: event.input,
            result: null,
          },
        ],
      };
    case 'tool-result':
      return { ...turn, blocks: withToolResult(turn.blocks, event) };
    case 'file-edit':
      return {
        ...turn,
        fileEdits: [
          ...turn.fileEdits,
          { toolUseId: event.toolUseId, path: event.path, operation: event.operation },
        ],
      };
    case 'usage':
      return {
        ...turn,
        usage: {
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          cacheReadTokens: event.cacheReadTokens,
          cacheWriteTokens: event.cacheWriteTokens,
          ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
        },
      };
    case 'permission-request':
      return { ...turn, blocks: [...turn.blocks, permissionBlock(event, receivedAt)] };
    case 'permission-resolved':
      return { ...turn, blocks: settlePermissions(turn.blocks, event.requestId, event.outcome) };
    case 'done':
      return {
        ...closeOpenRequests(turn, 'cancelled'),
        // Only a failed turn offers Try again, so an ended turn lets its crop go.
        request: turn.request === null ? null : { ...turn.request, images: [] },
        attachments: turn.attachments.map((attachment) => ({ ...attachment, image: null })),
        status: event.reason,
        result: event.result ?? null,
        durationMs: event.durationMs,
      };
    case 'error':
      return {
        ...closeOpenRequests(turn, event.code === 'permission-timeout' ? 'timed-out' : 'cancelled'),
        status: 'failed',
        error: { code: event.code, message: event.message, retryable: event.retryable },
      };
  }
}

/**
 * Lets go of the full images of every turn but `keepId`. Only the newest turn offers Try again,
 * so once a new turn starts, older failed or cut-off turns keep their previews and nothing more.
 */
function releaseOlderImages(turns: readonly Turn[], keepId: number): readonly Turn[] {
  return turns.map((turn) => {
    const holds =
      turn.attachments.some((attachment) => attachment.image !== null) ||
      (turn.request !== null && turn.request.images.length > 0);
    if (turn.turnId === keepId || !holds) return turn;
    return {
      ...turn,
      request: turn.request === null ? null : { ...turn.request, images: [] },
      attachments: turn.attachments.map((attachment) => ({ ...attachment, image: null })),
    };
  });
}

/** Apply `change` to the turn `turnId`, creating it when this is the first word of it. */
function updateTurn(
  turns: readonly Turn[],
  turnId: number,
  change: (turn: Turn) => Turn,
): readonly Turn[] {
  const index = turns.findIndex((turn) => turn.turnId === turnId);
  if (index === -1) return [...turns, change(newTurn(turnId))].sort((a, b) => a.turnId - b.turnId);
  return turns.map((turn, at) => (at === index ? change(turn) : turn));
}

/** The status a live session shows for its turns. */
function liveStatus(turns: readonly Turn[]): SessionStatus {
  return turns.some((turn) => turn.status === 'running') ? 'running' : 'idle';
}

function cutOff(turns: readonly Turn[]): readonly Turn[] {
  return turns.map((turn) =>
    turn.status === 'running'
      ? { ...closeOpenRequests(turn, 'cancelled'), status: 'cut-off' }
      : turn,
  );
}

/**
 * Put new turns on a session. A closed session has no process to finish a turn, so a turn that
 * appears or starts there (a send answer or an event that raced the close) is cut off at once.
 */
function withTurns(session: SessionView, turns: readonly Turn[], accepted = false): SessionView {
  if (session.status === 'closed') return { ...session, turns: cutOff(turns) };
  // A session stays sending until the send answer, which may come after the turn's first events.
  const status = session.status === 'sending' && !accepted ? 'sending' : liveStatus(turns);
  return { ...session, turns, status };
}

function closeSession(session: SessionView, closedBy: 'user' | 'sidecar-restart'): SessionView {
  if (session.status === 'closed') return session;
  return { ...session, status: 'closed', closedBy, turns: cutOff(session.turns) };
}

function updateSession(
  state: SessionsState,
  sessionId: string,
  change: (session: SessionView) => SessionView,
): SessionsState {
  const session = state.sessions[sessionId];
  if (session === undefined) return state;
  const next = change(session);
  return next === session
    ? state
    : { ...state, sessions: { ...state.sessions, [sessionId]: next } };
}

function openSession(
  state: SessionsState,
  action: SessionActionOf<'session-opened'>,
): SessionsState {
  const resumedFrom = action.resumedFrom ?? null;
  const session: SessionView = {
    sessionId: action.sessionId,
    providerId: action.startParams.providerId,
    startParams: action.startParams,
    status: 'idle',
    closedBy: null,
    turns: [],
    sendError: null,
    continued: action.continued ?? false,
    resumedFrom,
    resumedBy: null,
  };
  const opened: SessionsState = {
    ...state,
    sessions: { ...state.sessions, [action.sessionId]: session },
    order: [...state.order, action.sessionId],
  };
  if (resumedFrom === null) return opened;
  return updateSession(opened, resumedFrom, (from) => ({ ...from, resumedBy: action.sessionId }));
}

/** A new sidecar process has none of the old sessions, so every live one is closed. */
function loseLiveSessions(state: SessionsState): SessionsState {
  let next = state;
  for (const sessionId of state.order) {
    next = updateSession(next, sessionId, (session) => closeSession(session, 'sidecar-restart'));
  }
  return next;
}

type SessionActionOf<T extends SessionAction['type']> = Extract<SessionAction, { type: T }>;

/** Folds session requests, session events and sidecar status changes into the UI's sessions. */
export function sessionsReducer(state: SessionsState, action: SessionAction): SessionsState {
  switch (action.type) {
    case 'session-opened':
      return openSession(state, action);
    case 'send-requested':
      return updateSession(state, action.sessionId, (session) =>
        session.status === 'closed' ? session : { ...session, status: 'sending', sendError: null },
      );
    case 'send-accepted':
      return updateSession(state, action.sessionId, (session) =>
        withTurns(
          session,
          updateTurn(releaseOlderImages(session.turns, action.turnId), action.turnId, (turn) => ({
            ...turn,
            prompt: action.text,
            request: action.request ?? null,
            attachments: action.attachments ?? [],
          })),
          true,
        ),
      );
    case 'send-failed':
      return updateSession(state, action.sessionId, (session) =>
        session.status === 'closed'
          ? session
          : { ...session, status: liveStatus(session.turns), sendError: action.message },
      );
    case 'session-event':
      return updateSession(state, action.event.sessionId, (session) => {
        // A restarted sidecar's old sessions are gone; nothing more can arrive for them.
        if (session.closedBy === 'sidecar-restart') return session;
        return withTurns(
          session,
          updateTurn(session.turns, action.event.turnId, (turn) =>
            foldTurn(turn, action.event, action.receivedAt),
          ),
        );
      });
    case 'session-closed':
      return updateSession(state, action.sessionId, (session) => closeSession(session, 'user'));
    case 'session-lost':
      return updateSession(state, action.sessionId, (session) =>
        closeSession(session, 'sidecar-restart'),
      );
    case 'sidecar-status': {
      const next = { ...state, sidecar: action.status };
      return action.status.state === 'ready' ? next : loseLiveSessions(next);
    }
    case 'conversation-set': {
      const next = setConversation(state, action.key, action.sessionId);
      // A session that came up (a start or a resume) ends the failed start's report.
      return action.sessionId === null ? next : setStartFailure(next, action.key, null);
    }
    case 'start-pending':
      return setPendingStart(state, action.key, action.pending);
    case 'start-failed':
      return setStartFailure(state, action.key, { message: action.message, prompt: action.prompt });
    case 'start-prompt-taken': {
      const failure = state.startFailures[action.key];
      return failure === undefined || failure.prompt === null
        ? state
        : setStartFailure(state, action.key, { ...failure, prompt: null });
    }
    case 'start-failure-cleared':
      return setStartFailure(state, action.key, null);
    case 'started-over':
      return state.startedOver[action.key] === true
        ? state
        : { ...state, startedOver: { ...state.startedOver, [action.key]: true } };
    case 'session-model-set':
      return updateSession(state, action.sessionId, (session) => {
        if ((session.startParams.model ?? null) === action.model) return session;
        const rest = Object.fromEntries(
          Object.entries(session.startParams).filter(([name]) => name !== 'model'),
        ) as SessionStartParams;
        return {
          ...session,
          startParams: action.model === null ? rest : { ...rest, model: action.model },
        };
      });
    case 'model-chosen': {
      if ((state.modelChoices[action.key] ?? null) === action.model) return state;
      const others = Object.entries(state.modelChoices).filter(([place]) => place !== action.key);
      const kept =
        action.model === null ? others : [...others, [action.key, action.model] as const];
      return { ...state, modelChoices: Object.fromEntries(kept) };
    }
    case 'mode-chosen':
      return setModeChoice(state, action.key, action.mode);
  }
}

function setModeChoice(
  state: SessionsState,
  key: string,
  mode: PermissionMode | null,
): SessionsState {
  if ((state.modeChoices[key] ?? null) === mode) return state;
  const others = Object.entries(state.modeChoices).filter(([place]) => place !== key);
  const kept = mode === null ? others : [...others, [key, mode] as const];
  return { ...state, modeChoices: Object.fromEntries(kept) };
}

function setStartFailure(
  state: SessionsState,
  key: string,
  failure: StartFailure | null,
): SessionsState {
  if (failure === null && state.startFailures[key] === undefined) return state;
  const others = Object.entries(state.startFailures).filter(([place]) => place !== key);
  const kept = failure === null ? others : [...others, [key, failure] as const];
  return { ...state, startFailures: Object.fromEntries(kept) };
}

function setPendingStart(state: SessionsState, key: string, pending: boolean): SessionsState {
  if (pending && state.startFailures[key] !== undefined) {
    return setPendingStart(setStartFailure(state, key, null), key, true);
  }
  if ((state.pendingStarts[key] === true) === pending) return state;
  const others = Object.entries(state.pendingStarts).filter(([place]) => place !== key);
  const kept = pending ? [...others, [key, true as const] as const] : others;
  return { ...state, pendingStarts: Object.fromEntries(kept) };
}

function setConversation(
  state: SessionsState,
  key: string,
  sessionId: string | null,
): SessionsState {
  if ((state.conversations[key] ?? null) === sessionId) return state;
  const others = Object.entries(state.conversations).filter(([place]) => place !== key);
  const kept = sessionId === null ? others : [...others, [key, sessionId] as const];
  return { ...state, conversations: Object.fromEntries(kept) };
}
