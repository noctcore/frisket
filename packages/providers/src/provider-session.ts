import type { ProviderId, SessionEvent, SessionEventOf, TurnEndReason } from '@frisket/contracts';

import { ProviderError, toProviderError } from './errors.ts';
import { EventChannel } from './event-channel.ts';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** An event a provider emits during a turn. The base class adds the session and turn ids. */
export type TurnEventDraft = DistributiveOmit<
  Exclude<SessionEvent, { type: 'started' | 'done' | 'error' }>,
  'sessionId' | 'turnId'
>;

export type TerminalEvent = SessionEventOf<'done'> | SessionEventOf<'error'>;

export interface TurnInput {
  readonly text: string;
}

/** What a provider's `runTurn` gets: the turn id, an abort signal and the event sink. */
export interface TurnContext {
  readonly turnId: number;
  readonly signal: AbortSignal;
  emit(event: TurnEventDraft): void;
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
}

export interface SessionInit {
  readonly id: string;
  readonly providerId: ProviderId;
  readonly options: SessionOptions;
  readonly now?: () => number;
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
  private readonly channel = new EventChannel<SessionEvent>();
  private readonly now: () => number;
  private turnCounter = 0;
  private current: { controller: AbortController; finished: Promise<TerminalEvent> } | null = null;
  private closed = false;

  constructor(init: SessionInit) {
    this.id = init.id;
    this.providerId = init.providerId;
    this.options = init.options;
    this.now = init.now ?? (() => performance.now());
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
    const controller = new AbortController();
    const finished = this.drive(turnId, input, controller);
    this.current = { controller, finished };
    return { turnId, finished };
  }

  /** Abort the running turn, if any, and wait for its terminal event. */
  async interrupt(): Promise<void> {
    const current = this.current;
    if (current === null) return;
    current.controller.abort();
    await current.finished;
  }

  /** Interrupt any running turn, release the provider's resources and end the event stream. */
  async close(): Promise<void> {
    if (this.closed) return;
    await this.interrupt();
    this.closed = true;
    try {
      await this.dispose();
    } finally {
      this.channel.close();
    }
  }

  /** Run one turn, emitting its events through `context.emit`. */
  protected abstract runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome>;

  /** Release provider resources. Called once, from `close`. */
  protected dispose(): Promise<void> {
    return Promise.resolve();
  }

  private errorMeta(): { providerId: string } {
    return { providerId: this.providerId };
  }

  private async drive(
    turnId: number,
    input: TurnInput,
    controller: AbortController,
  ): Promise<TerminalEvent> {
    const startedAt = this.now();
    const ids = { sessionId: this.id, turnId };
    this.channel.push({
      type: 'started',
      ...ids,
      providerId: this.providerId,
      ...(this.options.model === undefined ? {} : { model: this.options.model }),
    });
    const context: TurnContext = {
      turnId,
      signal: controller.signal,
      emit: (draft) => {
        if (!controller.signal.aborted) this.channel.push({ ...draft, ...ids });
      },
    };
    let terminal: TerminalEvent;
    try {
      const outcome = await this.runTurn(input, context);
      terminal = {
        type: 'done',
        ...ids,
        reason: controller.signal.aborted ? 'interrupted' : outcome.reason,
        ...(outcome.result === undefined ? {} : { result: outcome.result }),
        durationMs: this.elapsed(startedAt),
      };
    } catch (error) {
      terminal = controller.signal.aborted
        ? { type: 'done', ...ids, reason: 'interrupted', durationMs: this.elapsed(startedAt) }
        : this.errorEvent(ids, error);
    }
    this.current = null;
    this.channel.push(terminal);
    return terminal;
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
