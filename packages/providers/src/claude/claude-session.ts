import {
  ProviderSession,
  type SessionInit,
  type TurnContext,
  type TurnInput,
  type TurnOutcome,
} from '../provider-session.ts';
import type { Launch } from '../process/windows-shim.ts';
import { ClaudeEventMapper } from './event-mapper.ts';
import type { Options, PermissionResult, query as sdkQuery } from './sdk.ts';

export type QueryFn = typeof sdkQuery;

/** Input fields the CLI's file tools use for the path they touch. */
const PATH_FIELDS = ['file_path', 'path', 'notebook_path'] as const;

/** The paths a tool call names, so the broker can refuse anything outside the project. */
export function toolPaths(input: Record<string, unknown>): string[] {
  return PATH_FIELDS.map((field) => input[field]).filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
}

export type ClaudeSessionInit = SessionInit & {
  readonly launch: Launch;
  readonly query: QueryFn;
  /** The curated environment for the CLI, already filtered by the provider. */
  readonly env: Readonly<Record<string, string>>;
};

/** True for the CLI's answer to a resume of a session it does not have. */
function isMissingSession(error: unknown): boolean {
  return error instanceof Error && /no conversation found/i.test(error.message);
}

/** Said in the chat when the saved conversation could not be continued. */
export const RESUME_FAILED_NOTICE =
  'The earlier conversation could not be continued, so this is a new one.\n\n';

/**
 * One Claude conversation. Each turn is one Agent SDK `query`, resumed from the previous turn's
 * SDK session id, against the user's own logged-in `claude` CLI. Filesystem settings are not
 * loaded (`settingSources: []`), so the user's global Claude setup does not leak into designs.
 */
export class ClaudeSession extends ProviderSession {
  private readonly launch: Launch;
  private readonly queryFn: QueryFn;
  private readonly env: Readonly<Record<string, string>>;
  private sdkSessionId: string | null;
  /** True until a turn that resumed `resumeSessionId` got an answer, so a stale id is caught. */
  private resumeUnconfirmed: boolean;
  /** The id the SDK gave a resumed turn that has not succeeded yet. */
  private unconfirmedId: string | null = null;
  /** The running turn's SDK query, so a forced stop can terminate its CLI child. */
  private running: { readonly turnId: number; readonly stream: ReturnType<QueryFn> } | null = null;

  constructor(init: ClaudeSessionInit) {
    super(init);
    this.launch = init.launch;
    this.queryFn = init.query;
    this.env = init.env;
    this.sdkSessionId = init.options.resumeSessionId ?? null;
    this.resumeUnconfirmed = this.sdkSessionId !== null;
  }

  protected override async runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    if (!this.resumeUnconfirmed) return this.attempt(input, context);
    const watch = { spoke: false };
    const watching: TurnContext = {
      ...context,
      emit: (draft) => {
        if (draft.type !== 'usage') watch.spoke = true;
        context.emit(draft);
      },
    };
    try {
      const outcome = await this.attempt(input, watching);
      this.resumeUnconfirmed = false;
      this.sdkSessionId = this.unconfirmedId ?? this.sdkSessionId;
      if (this.sdkSessionId !== null) this.reportProviderSessionId(this.sdkSessionId);
      return outcome;
    } catch (error) {
      // Only a saved session the CLI no longer has starts a new one. A logged-out CLI, a crash
      // or a missing binary must not: the retry would overwrite the saved conversation.
      if (watch.spoke || context.signal.aborted || !isMissingSession(error)) throw error;
      this.resumeUnconfirmed = false;
      this.sdkSessionId = null;
      context.emit({ type: 'text', text: RESUME_FAILED_NOTICE });
      return this.attempt(input, context);
    }
  }

  private async attempt(input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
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
      options: this.buildOptions(abortController, context),
    });
    const running = { turnId: context.turnId, stream };
    this.running = running;
    try {
      for await (const message of stream) {
        for (const draft of mapper.map(message)) context.emit(draft);
        // Kept as soon as the SDK reports it, so a turn that is interrupted or fails before its
        // result can still be resumed by the next one.
        if (mapper.sdkSessionId !== null) {
          // A resumed session names its conversation only once the resume worked, so a failed
          // turn never replaces the saved id.
          if (this.resumeUnconfirmed) this.unconfirmedId = mapper.sdkSessionId;
          else {
            this.sdkSessionId = mapper.sdkSessionId;
            this.reportProviderSessionId(mapper.sdkSessionId);
          }
        }
      }
    } finally {
      if (this.running === running) this.running = null;
    }
    return mapper.finish();
  }

  private async canUseTool(
    context: TurnContext,
    toolName: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
    blockedPath: string | undefined,
  ): Promise<PermissionResult> {
    const paths = toolPaths(input);
    if (blockedPath !== undefined) paths.push(blockedPath);
    const answer = await context.requestPermission({ toolName, input, paths, signal });
    return answer.allow
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: answer.reason };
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

  private buildOptions(abortController: AbortController, context: TurnContext): Options {
    const { cwd, model, systemPrompt } = this.options;
    return {
      cwd,
      abortController,
      // The project folder is the only directory the CLI may touch without asking; every
      // request it raises goes to the shell through the session's permission broker.
      additionalDirectories: [],
      canUseTool: (toolName, input, { signal, blockedPath }) =>
        this.canUseTool(context, toolName, input, signal, blockedPath),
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
