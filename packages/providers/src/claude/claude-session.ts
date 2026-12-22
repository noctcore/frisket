import type { PermissionPreview } from '@frisket/contracts';
import { type ChildProcess, spawn } from 'node:child_process';

import {
  ProviderSession,
  type SessionInit,
  type TurnContext,
  type TurnInput,
  type TurnOutcome,
} from '../provider-session.ts';
import { killChildren, trackChild } from '../process/child-registry.ts';
import { appendTail, describeStderr } from '../process/redact.ts';
import { ProviderError } from '../errors.ts';
import type { PermissionRequest } from '../permission-broker.ts';
import type { PermissionAction } from '../permission-policy.ts';
import type { TextEdit } from '../site-source.ts';
import type { Launch } from '../process/windows-shim.ts';
import { ClaudeEventMapper } from './event-mapper.ts';
import type { Options, PermissionResult, query as sdkQuery, SDKUserMessage } from './sdk.ts';

export type QueryFn = typeof sdkQuery;

/** Input fields the CLI's file tools use for the path they touch. */
const PATH_FIELDS = ['file_path', 'path', 'notebook_path'] as const;

/** The paths a tool call names, so the broker can refuse anything outside the project. */
export function toolPaths(input: Record<string, unknown>): string[] {
  return PATH_FIELDS.map((field) => input[field]).filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
}

/** The end of a child's stderr, and whether the stream has been read to its end. */
interface StderrCapture {
  tail: string;
  closed: boolean;
}

/**
 * The prompt of a turn with images: one user message with the images first and the text after
 * them, as an input stream. The stream stays open until the turn's stream ends (`done`), because
 * the CLI reads its permission answers from the same input and closing it early would cut them.
 */
export async function* promptWithImages(
  input: TurnInput,
  done: Promise<void>,
): AsyncGenerator<SDKUserMessage> {
  const images = (input.images ?? []).map((image) => ({
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: image.mediaType, data: image.data },
  }));
  yield {
    type: 'user',
    message: { role: 'user', content: [...images, { type: 'text', text: input.text }] },
    parent_tool_use_id: null,
  };
  await done;
}

/** How long a failed turn waits for the rest of the child's stderr. */
const STDERR_CLOSE_WAIT_MS = 500;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * What a CLI tool call would do, for the permission prompt: the full command of Bash, the old
 * and new text of Edit and MultiEdit, the content of Write. Other tools have none. Not bounded
 * here; the broker cuts it to the wire caps.
 */
export function toolPreview(
  toolName: string,
  input: Record<string, unknown>,
): PermissionPreview | undefined {
  const path = text(input.file_path) ?? '';
  switch (toolName) {
    case 'Bash': {
      const command = text(input.command);
      if (command === undefined) return undefined;
      return {
        kind: 'command',
        command,
        truncated: false,
        ...(input.run_in_background === true ? { background: true } : {}),
      };
    }
    case 'Write': {
      const content = text(input.content);
      return content === undefined
        ? undefined
        : { kind: 'file-write', path, after: content, truncated: false };
    }
    case 'Edit': {
      const before = text(input.old_string);
      const after = text(input.new_string);
      return before === undefined || after === undefined
        ? undefined
        : {
            kind: 'file-write',
            path,
            before,
            after,
            truncated: false,
            ...(input.replace_all === true ? { replaceAll: true } : {}),
          };
    }
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? (input.edits as unknown[]) : [];
      const pairs = edits.flatMap((edit) => {
        if (typeof edit !== 'object' || edit === null) return [];
        const fields = edit as Record<string, unknown>;
        const before = text(fields.old_string);
        const after = text(fields.new_string);
        return before === undefined || after === undefined
          ? []
          : [{ before, after, all: fields.replace_all === true }];
      });
      if (pairs.length === 0) return undefined;
      return {
        kind: 'file-write',
        path,
        before: pairs.map((pair) => pair.before).join('\n...\n'),
        after: pairs.map((pair) => pair.after).join('\n...\n'),
        truncated: false,
        ...(pairs.some((pair) => pair.all) ? { replaceAll: true } : {}),
      };
    }
    default:
      return undefined;
  }
}

/** One replacement of `Edit` or a `MultiEdit` entry; null when a field is missing. */
function replacementOf(fields: Record<string, unknown>): TextEdit | null {
  const before = text(fields.old_string);
  const after = text(fields.new_string);
  return before === undefined || after === undefined
    ? null
    : { before, after, all: fields.replace_all === true };
}

/**
 * The replacements of `Edit` and `MultiEdit` in the order the CLI applies them, so the broker
 * can work out the text they leave behind. Undefined for every other tool. A malformed entry
 * makes the whole list unusable (an empty-before entry), so the broker asks.
 */
export function toolEdits(
  toolName: string,
  input: Record<string, unknown>,
): readonly TextEdit[] | undefined {
  if (toolName === 'Edit') return [replacementOf(input) ?? { before: '', after: '', all: false }];
  if (toolName !== 'MultiEdit') return undefined;
  const entries = Array.isArray(input.edits) ? (input.edits as unknown[]) : [];
  return entries.map((entry) =>
    typeof entry === 'object' && entry !== null
      ? (replacementOf(entry as Record<string, unknown>) ?? { before: '', after: '', all: false })
      : { before: '', after: '', all: false },
  );
}

/** The CLI tools that write files; their session approvals cover files inside the project. */
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/**
 * What "allow for this session" covers for a CLI tool: Bash only its exact command string, the
 * file tools their writes inside the project, any other tool every call.
 */
export function grantOf(
  toolName: string,
  input: Record<string, unknown>,
): Pick<PermissionRequest, 'grantScope' | 'grantKey'> {
  if (toolName === 'Bash') {
    const command = text(input.command);
    if (command === undefined) return { grantScope: 'exact-command' };
    // The same command left running in the background is a different call from a foreground one.
    const background = input.run_in_background === true ? '\u0000background' : '';
    return { grantScope: 'exact-command', grantKey: `${command}${background}` };
  }
  return { grantScope: FILE_TOOLS.has(toolName) ? 'project-files' : 'tool' };
}

/** CLI tools that only read the files they name. Any other tool counts as `other`, and asks. */
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep']);

/** What a CLI tool call does, for the session's permission mode. */
export function actionOf(toolName: string): PermissionAction {
  if (toolName === 'Bash') return 'run-command';
  if (READ_TOOLS.has(toolName)) return 'read-file';
  return FILE_TOOLS.has(toolName) ? 'edit-file' : 'other';
}

export type ClaudeSessionInit = SessionInit & {
  readonly launch: Launch;
  readonly query: QueryFn;
  /** The curated environment for the CLI, already filtered by the provider. */
  readonly env: Readonly<Record<string, string>>;
  /**
   * A plugin folder that holds only the person's installed skills (see `prepareUserSkills`), or
   * null for none. Read at each turn, so skills installed meanwhile reach the next one.
   */
  readonly userSkills?: () => Promise<string | null>;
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
 * loaded (`settingSources: []`), so the user's global Claude setup does not leak into designs;
 * only their installed skills reach a session, through a skills-only plugin.
 */
export class ClaudeSession extends ProviderSession {
  private readonly launch: Launch;
  private readonly queryFn: QueryFn;
  private readonly env: Readonly<Record<string, string>>;
  private readonly userSkills: () => Promise<string | null>;
  private sdkSessionId: string | null;
  /** True until a turn that resumed `resumeSessionId` got an answer, so a stale id is caught. */
  private resumeUnconfirmed: boolean;
  /** The id the SDK gave a resumed turn that has not succeeded yet. */
  private unconfirmedId: string | null = null;
  /** The running turn's SDK query, so a forced stop can terminate its CLI child. */
  private running: { readonly turnId: number; readonly stream: ReturnType<QueryFn> } | null = null;
  /** The CLI children this session started that have not exited yet. */
  private readonly children = new Set<ChildProcess>();
  /** What each CLI child wrote to stderr (the last 2 KB), so a late write cannot cross children. */
  private readonly stderrOf = new WeakMap<ChildProcess, StderrCapture>();
  /** The most recently started CLI child, whose failure the running turn reports. */
  private latestChild: ChildProcess | null = null;

  constructor(init: ClaudeSessionInit) {
    super(init);
    this.launch = init.launch;
    this.queryFn = init.query;
    this.env = init.env;
    this.userSkills = init.userSkills ?? (() => Promise.resolve(null));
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
    let ended = (): void => undefined;
    const done = new Promise<void>((resolve) => {
      ended = resolve;
    });
    const options = await this.buildOptions(abortController, context);
    // A stop that came while the skills were being prepared ends the turn before a query starts.
    if (context.signal.aborted) return { reason: 'completed' };
    const stream = this.queryFn({
      prompt:
        input.images === undefined || input.images.length === 0
          ? input.text
          : promptWithImages(input, done),
      options,
    });
    const running = { turnId: context.turnId, stream };
    this.running = running;
    try {
      for await (const message of stream) {
        // The turn's answer is in: an image prompt's input stream may close now.
        if (message.type === 'result') ended();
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
    } catch (error) {
      throw await this.withStderr(error);
    } finally {
      ended();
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
    const preview = toolPreview(toolName, input);
    const edits = toolEdits(toolName, input);
    const answer = await context.requestPermission({
      toolName,
      input,
      paths,
      signal,
      ...(preview === undefined ? {} : { preview }),
      ...(edits === undefined ? {} : { edits }),
      ...grantOf(toolName, input),
      action: actionOf(toolName),
    });
    return answer.allow
      ? { behavior: 'allow', updatedInput: input }
      : { behavior: 'deny', message: answer.reason };
  }

  /**
   * The CLI ignored the abort. `close()` ends the query, but the SDK only signals the child after
   * a grace period, on timers that do not outlive the process, so the child is killed here
   * directly and waited for: the session reports idle only once nothing of the old turn is left.
   */
  protected override async terminateTurn(turnId: number): Promise<void> {
    const running = this.running;
    if (running?.turnId === turnId) {
      this.running = null;
      try {
        running.stream.close();
      } catch {
        // The child is killed below either way.
      }
    }
    await this.stopChildren();
  }

  /** A leftover child (a CLI that outlived its turn) must not outlive the session. */
  protected override async dispose(): Promise<void> {
    await this.stopChildren();
  }

  /**
   * Kill every child of this session and wait for the exits. Resolves with the number of children
   * still alive after `terminateMs`; the session then goes idle with a CLI that may still run
   * (it stays registered, so `dispose` and the exit hook kill it again).
   */
  private stopChildren(): Promise<number> {
    return killChildren(this.children, this.timeouts.terminateMs);
  }

  /** The SDK's exit error names only the exit code; add the (redacted) end of the CLI's stderr. */
  private async withStderr(error: unknown): Promise<unknown> {
    if (error instanceof ProviderError || !(error instanceof Error)) return error;
    if (!/^Claude Code process (exited|terminated)/.test(error.message)) return error;
    const capture = this.latestChild === null ? undefined : this.stderrOf.get(this.latestChild);
    if (this.latestChild === null || capture === undefined) return error;
    await waitForStderrEnd(this.latestChild, capture);
    const detail = describeStderr(capture.tail);
    if (detail.length === 0) return error;
    return new ProviderError('provider-failure', `${error.message}. stderr: ${detail}`, {
      cause: error,
      providerId: this.providerId,
    });
  }

  /** Starts the CLI like the SDK does, but keeps the child so it can be killed and waited for. */
  private readonly spawnCli: NonNullable<Options['spawnClaudeCodeProcess']> = (spawnOptions) => {
    const child = spawn(spawnOptions.command, spawnOptions.args, {
      ...(spawnOptions.cwd === undefined ? {} : { cwd: spawnOptions.cwd }),
      env: spawnOptions.env,
      signal: spawnOptions.signal,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    // Always drained (a full pipe would stall the CLI); only the end is kept.
    const capture: StderrCapture = { tail: '', closed: false };
    this.stderrOf.set(child, capture);
    this.latestChild = child;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      capture.tail = appendTail(capture.tail, chunk);
    });
    child.once('close', () => {
      capture.closed = true;
    });
    this.children.add(child);
    trackChild(child);
    const forget = (): void => {
      this.children.delete(child);
    };
    child.once('exit', forget);
    child.once('error', () => {
      if (child.pid === undefined) forget();
    });
    return child;
  };

  private async buildOptions(
    abortController: AbortController,
    context: TurnContext,
  ): Promise<Options> {
    const { cwd, systemPrompt } = this.options;
    // The model the turn started with, also for the retry of a resume that failed.
    const { model } = context;
    const skills = await this.userSkills();
    return {
      cwd,
      abortController,
      // The project folder is the only directory the CLI may touch without asking; every
      // request it raises goes to the session's permission broker, which applies Frisket's
      // permission mode. The CLI always runs in its `default` mode: its `bypassPermissions` would
      // skip `canUseTool` (so no .git or .frisket guard, and no mode change mid turn without a
      // restart), and its `dontAsk` denies what is not pre-approved, the opposite of ours.
      additionalDirectories: [],
      canUseTool: (toolName, input, { signal, blockedPath }) =>
        this.canUseTool(context, toolName, input, signal, blockedPath),
      pathToClaudeCodeExecutable: this.launch.path,
      ...(this.launch.runtime === null ? {} : { executable: this.launch.runtime }),
      env: { ...this.env },
      spawnClaudeCodeProcess: this.spawnCli,
      includePartialMessages: true,
      settingSources: [],
      // Inline `!` commands in a skill's text are never run; the CLI replaces them with a note.
      settings: { disableSkillShellExecution: true },
      // Only skills: the plugin is a Frisket-owned copy with no hooks, agents or MCP files.
      ...(skills === null
        ? {}
        : { plugins: [{ type: 'local' as const, path: skills, skipMcpDiscovery: true }] }),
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

/** Wait (bounded, starting now) until the child's stderr has been read to its end. */
function waitForStderrEnd(child: ChildProcess, capture: StderrCapture): Promise<void> {
  if (capture.closed) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, STDERR_CLOSE_WAIT_MS);
    timer.unref();
    child.once('close', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
