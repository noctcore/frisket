import {
  ProviderSession,
  type SessionInit,
  type TurnContext,
  type TurnInput,
  type TurnOutcome,
} from '../provider-session.ts';
import type { Launch } from '../process/windows-shim.ts';
import { ClaudeEventMapper } from './event-mapper.ts';
import type { Options, query as sdkQuery } from './sdk.ts';

export type QueryFn = typeof sdkQuery;

export type ClaudeSessionInit = SessionInit & {
  readonly launch: Launch;
  readonly query: QueryFn;
  /** The curated environment for the CLI, already filtered by the provider. */
  readonly env: Readonly<Record<string, string>>;
};

/**
 * One Claude conversation. Each turn is one Agent SDK `query`, resumed from the previous turn's
 * SDK session id, against the user's own logged-in `claude` CLI. Filesystem settings are not
 * loaded (`settingSources: []`), so the user's global Claude setup does not leak into designs.
 */
export class ClaudeSession extends ProviderSession {
  private readonly launch: Launch;
  private readonly queryFn: QueryFn;
  private readonly env: Readonly<Record<string, string>>;
  private sdkSessionId: string | null = null;
  /** The running turn's SDK query, so a forced stop can terminate its CLI child. */
  private running: { readonly turnId: number; readonly stream: ReturnType<QueryFn> } | null = null;

  constructor(init: ClaudeSessionInit) {
    super(init);
    this.launch = init.launch;
    this.queryFn = init.query;
    this.env = init.env;
  }

  protected override async runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    const abortController = new AbortController();
    context.signal.addEventListener(
      'abort',
      () => {
        abortController.abort();
      },
      { once: true },
    );
    const mapper = new ClaudeEventMapper();
    const stream = this.queryFn({
      prompt: input.text,
      options: this.buildOptions(abortController),
    });
    const running = { turnId: context.turnId, stream };
    this.running = running;
    try {
      for await (const message of stream) {
        for (const draft of mapper.map(message)) context.emit(draft);
        // Kept as soon as the SDK reports it, so a turn that is interrupted or fails before its
        // result can still be resumed by the next one.
        if (mapper.sdkSessionId !== null) this.sdkSessionId = mapper.sdkSessionId;
      }
    } finally {
      if (this.running === running) this.running = null;
    }
    return mapper.finish();
  }

  /**
   * The CLI ignored the abort. `close()` ends the query and terminates its child process (the SDK
   * sends SIGTERM, then SIGKILL if the child is still alive after its grace period).
   */
  protected override terminateTurn(turnId: number): void {
    const running = this.running;
    if (running?.turnId !== turnId) return;
    this.running = null;
    running.stream.close();
  }

  private buildOptions(abortController: AbortController): Options {
    const { cwd, model, systemPrompt } = this.options;
    return {
      cwd,
      abortController,
      pathToClaudeCodeExecutable: this.launch.path,
      ...(this.launch.runtime === null ? {} : { executable: this.launch.runtime }),
      env: { ...this.env },
      includePartialMessages: true,
      settingSources: [],
      permissionMode: 'default',
      mcpServersDelivery: 'argv',
      ...(model === undefined ? {} : { model }),
      ...(this.sdkSessionId === null ? {} : { resume: this.sdkSessionId }),
      ...(systemPrompt === undefined
        ? {}
        : { systemPrompt: { type: 'preset', preset: 'claude_code', append: systemPrompt } }),
    };
  }
}
