import type {
  ModelDescriptor,
  PermissionGrantScope,
  PermissionPreview,
  ProviderCapabilities,
  ProviderDetection,
} from '@frisket/contracts';

import { AgentProvider } from '../agent-provider.ts';
import { ProviderError } from '../errors.ts';
import type { PermissionAction } from '../permission-policy.ts';
import type { TextEdit } from '../site-source.ts';
import {
  ProviderSession,
  type SessionInit,
  type SessionOptions,
  type SessionTimeouts,
  type TurnContext,
  type TurnEventDraft,
  type TurnInput,
  type TurnOutcome,
} from '../provider-session.ts';

/**
 * Asks permission for a tool call. Allowed: the step emits a `tool-use` event and the turn goes
 * on. Denied: the turn fails with a `provider-failure` carrying the reason.
 */
export interface FakePermissionStep {
  readonly type: 'permission';
  readonly toolName: string;
  readonly input: unknown;
  readonly paths?: readonly string[];
  readonly preview?: PermissionPreview;
  readonly grantScope?: PermissionGrantScope;
  readonly grantKey?: string;
  readonly action?: PermissionAction;
  readonly edits?: readonly TextEdit[];
}

/** One scripted step: an event to emit, an error to throw, or a permission to ask. */
export type FakeStep =
  TurnEventDraft | { readonly type: 'fail'; readonly error: ProviderError } | FakePermissionStep;

export type FakeScript = (input: TurnInput) => readonly FakeStep[];

export interface FakeProviderOptions {
  readonly id?: string;
  readonly detection?: Partial<Omit<ProviderDetection, 'providerId' | 'displayName'>>;
  readonly script?: FakeScript;
  /** Delay before each step, so tests can interrupt a turn in flight. */
  readonly stepDelayMs?: number;
  /**
   * Turns ignore the abort signal and keep stepping until the base class force-stops them, like
   * a CLI that does not answer an interrupt. Pair it with a short `timeouts.interruptMs`.
   */
  readonly ignoreAbort?: boolean;
  /** Whether sessions take a model change (default true); false makes `setModel` refuse. */
  readonly switchModel?: boolean;
  /** Passed to every session, so tests can shorten the interrupt and dispose bounds. */
  readonly timeouts?: SessionTimeouts;
}

/** Echoes the prompt back in chunks with one file edit, like a tiny agent turn. */
export const echoScript: FakeScript = (input) => {
  const words = input.text.split(/(?<=\s)/);
  return [
    ...words.map((text): FakeStep => ({ type: 'text', text })),
    {
      type: 'tool-use',
      toolUseId: 'fake-tool-1',
      toolName: 'Write',
      input: { file_path: 'a.txt' },
    },
    { type: 'tool-result', toolUseId: 'fake-tool-1', isError: false, content: 'written' },
    { type: 'file-edit', toolUseId: 'fake-tool-1', path: 'a.txt', operation: 'create' },
    {
      type: 'usage',
      inputTokens: input.text.length,
      outputTokens: input.text.length,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
    },
  ];
};

/** Waits `ms`, rejecting early on abort unless `signal` is null (the turn ignores aborts). */
function wait(ms: number, signal: AbortSignal | null): Promise<void> {
  if (signal === null) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

type FakeSessionInit = SessionInit & {
  readonly script: FakeScript;
  readonly stepDelayMs: number;
  readonly ignoreAbort: boolean;
  readonly work: FakeWork;
};

/** Counts the turn loops that are still stepping, so a test can see whether work really stopped. */
interface FakeWork {
  active: number;
}

class FakeSession extends ProviderSession {
  private readonly script: FakeScript;
  private readonly stepDelayMs: number;
  private readonly ignoreAbort: boolean;
  /** Turns force-stopped by the base class. Their loops stop at the next step. */
  private readonly terminated = new Set<number>();
  private readonly work: FakeWork;
  /** Resolvers waiting for a force-stopped turn's loop to leave. */
  private readonly loopExits = new Map<number, () => void>();
  private readonly looping = new Set<number>();

  constructor(init: FakeSessionInit) {
    super(init);
    this.script = init.script;
    this.stepDelayMs = init.stepDelayMs;
    this.ignoreAbort = init.ignoreAbort;
    this.work = init.work;
  }

  protected override async runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    this.work.active += 1;
    this.looping.add(context.turnId);
    try {
      return await this.step(input, context);
    } finally {
      this.work.active -= 1;
      this.looping.delete(context.turnId);
      this.loopExits.get(context.turnId)?.();
      this.loopExits.delete(context.turnId);
    }
  }

  private async step(input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    const textParts: string[] = [];
    // Like a real provider: the id of the conversation, the saved one when it is continued.
    this.reportProviderSessionId(this.options.resumeSessionId ?? `fake-${this.id}`);
    const signal = this.ignoreAbort ? null : context.signal;
    for (const step of this.script(input)) {
      await wait(this.stepDelayMs, signal);
      if (this.terminated.has(context.turnId)) throw new Error('turn was force-stopped');
      if (step.type === 'fail') throw step.error;
      if (step.type === 'permission') {
        await this.askPermission(step, context);
        continue;
      }
      if (step.type === 'text') textParts.push(step.text);
      context.emit(step);
    }
    return { reason: 'completed', result: textParts.join('') };
  }

  private async askPermission(step: FakePermissionStep, context: TurnContext): Promise<void> {
    const answer = await context.requestPermission({
      toolName: step.toolName,
      input: step.input,
      ...(step.paths === undefined ? {} : { paths: step.paths }),
      ...(step.preview === undefined ? {} : { preview: step.preview }),
      ...(step.grantScope === undefined ? {} : { grantScope: step.grantScope }),
      ...(step.grantKey === undefined ? {} : { grantKey: step.grantKey }),
      ...(step.action === undefined ? {} : { action: step.action }),
      ...(step.edits === undefined ? {} : { edits: step.edits }),
    });
    if (!answer.allow) {
      throw new ProviderError('provider-failure', `permission denied: ${answer.reason}`, {
        providerId: this.providerId,
      });
    }
    context.emit({
      type: 'tool-use',
      toolUseId: `fake-${step.toolName}-${String(context.turnId)}`,
      toolName: step.toolName,
      input: step.input,
    });
  }

  /** Marks the turn stopped and returns once its loop has really left. */
  protected override terminateTurn(turnId: number): Promise<void> {
    this.terminated.add(turnId);
    if (!this.looping.has(turnId)) return Promise.resolve();
    return new Promise((resolve) => {
      this.loopExits.set(turnId, resolve);
    });
  }
}

/** A deterministic provider for tests: no process, no network, scripted turns. */
export class FakeProvider extends AgentProvider {
  readonly id: string;
  readonly displayName = 'Fake';
  private readonly options: FakeProviderOptions;
  private readonly work: FakeWork = { active: 0 };

  /** Turn loops still stepping. Zero once every turn ended or was really stopped. */
  get activeTurns(): number {
    return this.work.active;
  }

  constructor(options: FakeProviderOptions = {}) {
    super();
    this.id = options.id ?? 'fake';
    this.options = options;
  }

  override detect(): Promise<ProviderDetection> {
    return Promise.resolve({
      providerId: this.id,
      displayName: this.displayName,
      installed: true,
      version: '1.0.0',
      auth: 'logged-in',
      problems: [],
      ...this.options.detection,
    });
  }

  override capabilities(): ProviderCapabilities {
    return {
      streaming: true,
      interrupt: true,
      resume: false,
      fileEdits: true,
      costReporting: true,
      images: true,
      permissions: true,
      switchModel: this.options.switchModel ?? true,
    };
  }

  override listModels(): Promise<ModelDescriptor[]> {
    return Promise.resolve([{ id: 'fake-1', displayName: 'Fake 1', isDefault: true }]);
  }

  protected override createSession(id: string, options: SessionOptions): ProviderSession {
    return new FakeSession({
      id,
      providerId: this.id,
      options,
      script: this.options.script ?? echoScript,
      stepDelayMs: this.options.stepDelayMs ?? 1,
      ignoreAbort: this.options.ignoreAbort ?? false,
      work: this.work,
      canSwitchModel: this.options.switchModel ?? true,
      ...(this.options.timeouts === undefined ? {} : { timeouts: this.options.timeouts }),
    });
  }
}
