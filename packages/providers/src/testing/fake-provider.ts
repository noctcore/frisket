import type { ModelDescriptor, ProviderCapabilities, ProviderDetection } from '@frisket/contracts';

import { AgentProvider } from '../agent-provider.ts';
import { type ProviderError } from '../errors.ts';
import {
  ProviderSession,
  type SessionInit,
  type SessionOptions,
  type TurnContext,
  type TurnEventDraft,
  type TurnInput,
  type TurnOutcome,
} from '../provider-session.ts';

/** One scripted step: an event to emit, or an error to throw at that point. */
export type FakeStep = TurnEventDraft | { readonly type: 'fail'; readonly error: ProviderError };

export type FakeScript = (input: TurnInput) => readonly FakeStep[];

export interface FakeProviderOptions {
  readonly id?: string;
  readonly detection?: Partial<Omit<ProviderDetection, 'providerId' | 'displayName'>>;
  readonly script?: FakeScript;
  /** Delay before each step, so tests can interrupt a turn in flight. */
  readonly stepDelayMs?: number;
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

function wait(ms: number, signal: AbortSignal): Promise<void> {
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

class FakeSession extends ProviderSession {
  private readonly script: FakeScript;
  private readonly stepDelayMs: number;

  constructor(init: SessionInit & { script: FakeScript; stepDelayMs: number }) {
    super(init);
    this.script = init.script;
    this.stepDelayMs = init.stepDelayMs;
  }

  protected override async runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    const textParts: string[] = [];
    for (const step of this.script(input)) {
      await wait(this.stepDelayMs, context.signal);
      if (step.type === 'fail') throw step.error;
      if (step.type === 'text') textParts.push(step.text);
      context.emit(step);
    }
    return { reason: 'completed', result: textParts.join('') };
  }
}

/** A deterministic provider for tests: no process, no network, scripted turns. */
export class FakeProvider extends AgentProvider {
  readonly id: string;
  readonly displayName = 'Fake';
  private readonly options: FakeProviderOptions;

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
      images: false,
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
    });
  }
}
