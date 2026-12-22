import type {
  PermissionDecision,
  PermissionMode,
  ProviderId,
  SessionEvent,
  SessionEventOf,
  TurnEndReason,
  TurnImage,
} from '@frisket/contracts';

import { ProviderError, toProviderError } from './errors.ts';
import { EventChannel } from './event-channel.ts';
import {
  type PermissionAnswer,
  PermissionBroker,
  type PermissionRequest,
} from './permission-broker.ts';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An event a provider emits during a turn. The base class adds the session and turn ids. */
export type TurnEventDraft = DistributiveOmit<
  Exclude<
    SessionEvent,
    { type: 'started' | 'done' | 'error' | 'permission-request' | 'permission-resolved' }
  >,
  'sessionId' | 'turnId'
>;

export type TerminalEvent = SessionEventOf<'done'> | SessionEventOf<'error'>;

export interface TurnInput {
  readonly text: string;
  /** Images sent with the text, such as the crop of a selected element. */
  readonly images?: readonly TurnImage[];
}

/** What a provider's `runTurn` gets: the turn id, an abort signal and the event sink. */
export interface TurnContext {
  readonly turnId: number;
  /**
   * The model this turn runs on, fixed when the turn starts: a {@link ProviderSession.setModel}
   * call during the turn applies to the next one. Undefined is the provider's default.
   */
  readonly model: string | undefined;
  readonly signal: AbortSignal;
  emit(event: TurnEventDraft): void;
  /**
   * Ask the shell before a tool call that needs approval. Emits a `permission-request` event and
   * resolves with the answer. Denies without asking when a path in `request.paths` is outside
   * the project or starts with `~` (a lexical check: symlinks are not followed); denies when
   * the turn is interrupted, the session closes or nobody answers in `permissionMs` (the turn
   * then ends with a `permission-timeout` error). Never rejects.
   */
  requestPermission(request: PermissionRequest): Promise<PermissionAnswer>;
}

/** How `runTurn` ended. Throwing instead ends the turn with an `error` event. */
export interface TurnOutcome {
  readonly reason: Exclude<TurnEndReason, 'interrupted'>;
  readonly result?: string;
}

export interface TurnHandle {
  readonly turnId: number;
  /** Resolves with the turn's single terminal event. Never rejects. */
  readonly finished: Promise<TerminalEvent>;
}

export type SessionState = 'idle' | 'running' | 'closed';

export interface SessionOptions {
  /** Absolute working directory the agent runs in. */
  readonly cwd: string;
  readonly model?: string;
  readonly systemPrompt?: string;
  /**
   * The provider's own id of an earlier conversation to continue, as saved from
   * {@link ProviderSession.providerSessionId}. A provider that cannot find it starts fresh and
   * says so in the conversation.
   */
  readonly resumeSessionId?: string;
  /**
   * Which tool calls run without asking at the start (default `ask-before-shell`, the settings'
   * default). {@link ProviderSession.setPermissionMode} changes it later.
   */
  readonly permissionMode?: PermissionMode;
}

/** Upper bounds on waiting for a provider, so a stuck provider cannot hang shutdown. */
export interface SessionTimeouts {
  /**
   * After aborting, how long to wait for `runTurn` before force-stopping the turn with
   * {@link ProviderSession.terminateTurn} and ending it with an `interrupt-timeout` error.
   */
  readonly interruptMs?: number;
  /** How long a forced stop waits for {@link ProviderSession.terminateTurn} to finish. */
  readonly terminateMs?: number;
  /** How long `close` waits for `dispose`. */
  readonly disposeMs?: number;
  /** How long a permission request waits for an answer before it is denied. */
  readonly permissionMs?: number;
}

export const DEFAULT_SESSION_TIMEOUTS: Required<SessionTimeouts> = {
  interruptMs: 10_000,
  terminateMs: 3_000,
  disposeMs: 5_000,
  permissionMs: 120_000,
};

export interface SessionInit {
  readonly id: string;
  readonly providerId: ProviderId;
  readonly options: SessionOptions;
  readonly now?: () => number;
  readonly timeouts?: SessionTimeouts;
  /** Receives what an event listener threw. A throwing listener never affects the turn. */
  readonly onListenerError?: (error: unknown) => void;
  /**
   * Whether `setModel` is accepted: a provider passes its `switchModel` capability (one source of
   * truth) and reads `TurnContext.model` in `runTurn`. Default false, so a provider opts in.
   */
  readonly canSwitchModel?: boolean;
}

/** The running turn. `end` settles it once; later calls are ignored. */
interface ActiveTurn {
  readonly ids: { readonly sessionId: string; readonly turnId: number };
  readonly controller: AbortController;
  readonly startedAt: number;
  readonly finished: Promise<TerminalEvent>;
  /** Set when the session decided the turn fails, such as an unanswered permission request. */
  failure: ProviderError | null;
  /** True once the turn has its terminal event. */
  settled: boolean;
  /** True once a forced stop has begun, so it runs at most once per turn. */
  forceStopped: boolean;
  end(terminal: TerminalEvent): void;
}

/** Resolves after `ms`, without keeping the process alive for it. */
function delay(ms: number): Promise<'timeout'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve('timeout');
    }, ms);
    if (typeof timer === 'object') timer.unref();
  });
}

/**
 * One conversation with a provider. The base class owns the lifecycle so every provider behaves
 * the same on the wire: a turn always opens with `started` and closes with exactly one `done` or
 * `error`; one turn runs at a time; `interrupt` aborts the running turn; `close` ends the event
 * stream. A provider implements `runTurn` (and `dispose` when it holds resources).
 */
export abstract class ProviderSession {
  readonly id: string;
  readonly providerId: ProviderId;
  protected readonly options: SessionOptions;
  private readonly channel: EventChannel<SessionEvent>;
  private readonly now: () => number;
  private turnCounter = 0;
  protected readonly timeouts: Required<SessionTimeouts>;
  private current: ActiveTurn | null = null;
  private closed = false;
  private readonly permissions: PermissionBroker;
  private savedProviderId: string | null = null;
  private nextModel: string | undefined;
  private readonly canSwitchModel: boolean;
  private readonly providerIdListeners = new Set<(id: string) => void>();

  constructor(init: SessionInit) {
    this.id = init.id;
    this.providerId = init.providerId;
    this.options = init.options;
    this.nextModel = init.options.model;
    this.canSwitchModel = init.canSwitchModel ?? false;
    this.now = init.now ?? (() => performance.now());
    this.timeouts = { ...DEFAULT_SESSION_TIMEOUTS, ...init.timeouts };
    this.permissions = new PermissionBroker(
      init.options.cwd,
      this.timeouts.permissionMs,
      undefined,
      init.options.permissionMode,
    );
    this.channel = new EventChannel<SessionEvent>(
      init.onListenerError === undefined ? {} : { onListenerError: init.onListenerError },
    );
  }

  get state(): SessionState {
    if (this.closed) return 'closed';
    return this.current === null ? 'idle' : 'running';
  }

  /** Every event of every turn, until the session closes. */
  events(): AsyncIterable<SessionEvent> {
    return this.channel;
  }

  /** Push-style access to the same events. Returns the unsubscribe function. */
  onEvent(listener: (event: SessionEvent) => void): () => void {
    return this.channel.subscribe(listener);
  }

  /**
   * The provider's own id of this conversation, once it reported one; what a later session
   * passes as `resumeSessionId` to continue it. Null before the first turn reports it.
   */
  get providerSessionId(): string | null {
    return this.savedProviderId;
  }

  /** Called each time the provider reports (or changes) its id of this conversation. */
  onProviderSessionId(listener: (id: string) => void): () => void {
    this.providerIdListeners.add(listener);
    return () => {
      this.providerIdListeners.delete(listener);
    };
  }

  /** For a provider: record the id it gave this conversation. Repeats of the same id are ignored. */
  protected reportProviderSessionId(id: string): void {
    if (id === this.savedProviderId) return;
    this.savedProviderId = id;
    for (const listener of this.providerIdListeners) {
      try {
        listener(id);
      } catch {
        // A listener that throws never affects the turn.
      }
    }
  }

  /** Start a turn. Throws a {@link ProviderError} when the session cannot take one now. */
  send(input: TurnInput): TurnHandle {
    if (this.closed) {
      throw new ProviderError('session-closed', `session ${this.id} is closed`, this.errorMeta());
    }
    if (this.current !== null) {
      throw new ProviderError(
        'session-busy',
        `session ${this.id} is already running a turn`,
        this.errorMeta(),
      );
    }
    if (input.text.trim().length === 0) {
      throw new ProviderError('invalid-input', 'a turn needs non-empty text', this.errorMeta());
    }
    this.turnCounter += 1;
    const turnId = this.turnCounter;
    const turn = this.createTurn(turnId);
    // The turn is current before `started` goes out, so listeners already see `running`.
    this.current = turn;
    this.drive(turn, input).catch((error: unknown) => {
      turn.end(this.errorEvent(turn.ids, error));
    });
    return { turnId, finished: turn.finished };
  }

  /**
   * Abort the running turn, if any, and wait for its terminal event. A provider that ignores the
   * abort gets `interruptMs`; then the base class force-stops the turn through
   * {@link terminateTurn} and ends it with one `interrupt-timeout` error, leaving the session idle
   * so it can still take a turn or close.
   */
  async interrupt(): Promise<void> {
    const turn = this.current;
    if (turn === null) return;
    await this.abortTurn(turn);
  }

  /**
   * Answer a `permission-request` event of the running turn. Throws a {@link ProviderError}:
   * `session-closed` after close, `invalid-input` when no such request is waiting.
   */
  replyPermission(requestId: string, decision: PermissionDecision, reason?: string): void {
    if (this.closed) {
      throw new ProviderError('session-closed', `session ${this.id} is closed`, this.errorMeta());
    }
    this.permissions.reply(requestId, decision, reason);
  }

  /** The model the next turn starts with; undefined is the provider's default. */
  get model(): string | undefined {
    return this.nextModel;
  }

  /**
   * Change the model from the next turn on. A running turn keeps the model it started with (each
   * turn reads the model once, when it starts), so this is safe to call at any time. `undefined`
   * goes back to the provider's default. Throws `session-closed` after close and `unsupported`
   * for a provider that cannot switch.
   */
  setModel(model: string | undefined): void {
    if (this.closed) {
      throw new ProviderError('session-closed', `session ${this.id} is closed`, this.errorMeta());
    }
    if (!this.canSwitchModel) {
      throw new ProviderError(
        'unsupported',
        `${this.providerId} cannot change the model of a running chat`,
        this.errorMeta(),
      );
    }
    this.nextModel = model;
  }

  /** The permission mode the session's next tool call is judged by. */
  get permissionMode(): PermissionMode {
    return this.permissions.mode;
  }

  /**
   * Change which tool calls run without asking, from the next tool call on, also in a running
   * turn. A request already waiting keeps waiting for its answer. Switching to `always-ask`
   * forgets the session's approvals. Throws `session-closed` after close.
   */
  setPermissionMode(mode: PermissionMode): void {
    if (this.closed) {
      throw new ProviderError('session-closed', `session ${this.id} is closed`, this.errorMeta());
    }
    this.permissions.setMode(mode);
  }

  /**
   * Forget every "allow for this session" answer, so each later tool call asks again.
   * {@link setPermissionMode} does it on a switch to the mode that always asks.
   */
  forgetApprovals(): void {
    this.permissions.forgetApprovals();
  }

  /**
   * Interrupt any running turn, release the provider's resources (waiting at most `disposeMs`)
   * and end the event stream.
   */
  async close(): Promise<void> {
    if (this.closed) return;
    await this.interrupt();
    this.closed = true;
    this.permissions.clear('the session closed');
    try {
      await Promise.race([this.dispose(), delay(this.timeouts.disposeMs)]);
    } finally {
      this.channel.close();
    }
  }

  /** Run one turn, emitting its events through `context.emit`. */
  protected abstract runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome>;

  /**
   * Force-stop a turn that ignored its abort signal for `interruptMs`: kill the CLI child, close
   * the stream, drop whatever the turn holds. Called at most once per turn, after the abort, and
   * never for a turn that already ended. It must not wait for the turn itself, but it should
   * return only once the work is really gone (the session stays busy until it does, so the next
   * turn cannot overlap the old one); the wait is bounded by `terminateMs`. Whatever it throws or
   * however long it takes, the turn ends with an `interrupt-timeout` error. Events the turn emits
   * afterwards are dropped. Optional: a provider that holds no process has nothing to stop.
   */
  protected terminateTurn?(turnId: number): void | Promise<void>;

  /** Release provider resources. Called once, from `close`. */
  protected dispose(): Promise<void> {
    return Promise.resolve();
  }

  private errorMeta(): { providerId: string } {
    return { providerId: this.providerId };
  }

  private createTurn(turnId: number): ActiveTurn {
    let resolve: (terminal: TerminalEvent) => void = () => undefined;
    const finished = new Promise<TerminalEvent>((done) => {
      resolve = done;
    });
    let settled = false;
    const turn: ActiveTurn = {
      ids: { sessionId: this.id, turnId },
      controller: new AbortController(),
      startedAt: this.now(),
      finished,
      failure: null,
      settled: false,
      forceStopped: false,
      end: (terminal) => {
        if (settled) return;
        settled = true;
        turn.settled = true;
        if (this.current === turn) this.current = null;
        this.permissions.denyTurn(turnId, 'the turn ended');
        this.channel.push(terminal);
        resolve(terminal);
      },
    };
    return turn;
  }

  private async drive(turn: ActiveTurn, input: TurnInput): Promise<void> {
    const { ids, controller } = turn;
    // Read once: a model change during this turn waits for the next one.
    const model = this.nextModel;
    this.channel.push({
      type: 'started',
      ...ids,
      providerId: this.providerId,
      ...(model === undefined ? {} : { model }),
    });
    const context: TurnContext = {
      turnId: ids.turnId,
      model,
      signal: controller.signal,
      emit: (draft) => {
        if (!controller.signal.aborted) this.channel.push({ ...draft, ...ids });
      },
      requestPermission: (request) =>
        this.permissions.request(
          {
            turnId: ids.turnId,
            signal: controller.signal,
            emit: (draft) => {
              if (!controller.signal.aborted) this.channel.push({ ...draft, ...ids });
            },
            // Pushed even after an abort: the broker settles before the terminal event, and a
            // transcript must record how every request it showed ended.
            resolved: (draft) => {
              this.channel.push({ ...draft, ...ids });
            },
            fail: (error) => {
              turn.failure ??= error;
              void this.abortTurn(turn);
            },
          },
          request,
        ),
    };
    try {
      const outcome = await this.runTurn(input, context);
      // A force-stopped turn is ended by `forceStop` alone, once its work is really gone.
      if (turn.forceStopped) return;
      if (turn.failure !== null) {
        turn.end(this.errorEvent(ids, turn.failure));
        return;
      }
      turn.end({
        type: 'done',
        ...ids,
        reason: controller.signal.aborted ? 'interrupted' : outcome.reason,
        ...(outcome.result === undefined ? {} : { result: outcome.result }),
        durationMs: this.elapsed(turn.startedAt),
      });
    } catch (error) {
      if (turn.forceStopped) return;
      if (turn.failure !== null) turn.end(this.errorEvent(ids, turn.failure));
      else
        turn.end(controller.signal.aborted ? this.interrupted(turn) : this.errorEvent(ids, error));
    }
  }

  /** Abort a turn and wait for it, force-stopping it if it ignores the abort for `interruptMs`. */
  private async abortTurn(turn: ActiveTurn): Promise<void> {
    turn.controller.abort();
    const settled = await Promise.race([turn.finished, delay(this.timeouts.interruptMs)]);
    if (settled === 'timeout') await this.forceStop(turn);
  }

  private async forceStop(turn: ActiveTurn): Promise<void> {
    // The turn can settle on its own while the timer fires; its provider work is then already
    // over, and a stop hook that kills a long-lived process must not run after a good turn.
    if (turn.settled || turn.forceStopped) {
      await turn.finished;
      return;
    }
    turn.forceStopped = true;
    try {
      // The session stays busy until the work is really gone, bounded by `terminateMs`.
      await Promise.race([
        Promise.resolve(this.terminateTurn?.(turn.ids.turnId)),
        delay(this.timeouts.terminateMs),
      ]);
    } catch {
      // The turn ends below regardless; a failing kill must not keep the session busy.
    }
    turn.end(this.forceStopEvent(turn));
  }

  /** The terminal event of a turn that had to be force-stopped. */
  private forceStopEvent(turn: ActiveTurn): TerminalEvent {
    return this.errorEvent(
      turn.ids,
      turn.failure ??
        new ProviderError(
          'interrupt-timeout',
          `the turn did not stop within ${String(this.timeouts.interruptMs)} ms of the interrupt and was force-stopped`,
          this.errorMeta(),
        ),
    );
  }

  private interrupted(turn: ActiveTurn): TerminalEvent {
    return {
      type: 'done',
      ...turn.ids,
      reason: 'interrupted',
      durationMs: this.elapsed(turn.startedAt),
    };
  }

  private errorEvent(ids: { sessionId: string; turnId: number }, error: unknown): TerminalEvent {
    const failure = toProviderError(error, this.providerId);
    return {
      type: 'error',
      ...ids,
      code: failure.code,
      message: failure.message,
      retryable: failure.retryable,
    };
  }

  private elapsed(startedAt: number): number {
    return Math.max(0, Math.round(this.now() - startedAt));
  }
}
