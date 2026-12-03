import type { ModelDescriptor, ProviderCapabilities, ProviderDetection } from '@frisket/contracts';

import { AgentProvider, type DetectOptions } from '../agent-provider.ts';
import { ProviderError } from '../errors.ts';
import { type CommandRunner, nodeCommandRunner } from '../process/command-runner.ts';
import { findExecutable, isFile } from '../process/find-executable.ts';
import type { ProviderSession, SessionOptions } from '../provider-session.ts';
import { type Launch, resolveLaunch } from '../process/windows-shim.ts';
import { ClaudeSession, type QueryFn } from './claude-session.ts';
import { claudeFallbackPaths, detectClaude } from './detect.ts';
import { query } from './sdk.ts';

export interface ClaudeProviderDeps {
  readonly runner?: CommandRunner;
  /** Returns the `claude` executable path, or null when it is not installed. */
  readonly locate?: () => string | null;
  readonly query?: QueryFn;
  readonly env?: NodeJS.ProcessEnv;
  /** Turns the located CLI into what the SDK can spawn (resolves Windows npm shims). */
  readonly resolveLaunch?: (executable: string) => Launch | null;
}

/** Env override for the CLI path, for machines where `claude` lives somewhere unusual. */
export const CLAUDE_PATH_ENV = 'FRISKET_CLAUDE_PATH';

const MODELS: readonly ModelDescriptor[] = [
  { id: 'sonnet', displayName: 'Sonnet', description: 'Balanced default', isDefault: true },
  { id: 'opus', displayName: 'Opus', description: 'Most capable', isDefault: false },
  { id: 'haiku', displayName: 'Haiku', description: 'Fastest', isDefault: false },
];

/**
 * Claude through the Agent SDK, driving the `claude` CLI already installed and signed in on this
 * machine. Frisket never sees or stores credentials: the CLI owns the login.
 */
export class ClaudeProvider extends AgentProvider {
  readonly id = 'claude';
  readonly displayName = 'Claude';
  private readonly runner: CommandRunner;
  private readonly locate: () => string | null;
  private readonly queryFn: QueryFn;
  private readonly env: NodeJS.ProcessEnv;
  private readonly resolveLaunch: (executable: string) => Launch | null;
  private executablePath: string | null = null;

  constructor(deps: ClaudeProviderDeps = {}) {
    super();
    this.env = deps.env ?? process.env;
    this.runner = deps.runner ?? nodeCommandRunner;
    this.queryFn = deps.query ?? query;
    this.locate = deps.locate ?? (() => this.locateDefault());
    this.resolveLaunch = deps.resolveLaunch ?? ((executable) => resolveLaunch(executable));
  }

  override async detect(options: DetectOptions = {}): Promise<ProviderDetection> {
    const detection = await detectClaude({
      runner: this.runner,
      locate: this.locate,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    this.executablePath = detection.executablePath ?? null;
    return detection;
  }

  override capabilities(): ProviderCapabilities {
    return {
      streaming: true,
      interrupt: true,
      resume: true,
      fileEdits: true,
      costReporting: true,
      images: false,
    };
  }

  override listModels(): Promise<ModelDescriptor[]> {
    return Promise.resolve([...MODELS]);
  }

  protected override createSession(id: string, options: SessionOptions): ProviderSession {
    const executablePath = this.executablePath ?? this.locate();
    if (executablePath === null) {
      throw new ProviderError('not-installed', 'the claude CLI is not installed', {
        providerId: this.id,
      });
    }
    const launch = this.resolveLaunch(executablePath);
    if (launch === null) {
      throw new ProviderError(
        'unsupported',
        `cannot start the claude CLI through the shim at ${executablePath}; install the native Claude Code build or set ${CLAUDE_PATH_ENV} to claude.exe`,
        { providerId: this.id },
      );
    }
    return new ClaudeSession({
      id,
      providerId: this.id,
      options,
      launch,
      query: this.queryFn,
      env: this.env,
    });
  }

  private locateDefault(): string | null {
    const override = this.env[CLAUDE_PATH_ENV];
    if (override !== undefined && override.length > 0) return isFile(override) ? override : null;
    return findExecutable('claude', { env: this.env, fallbacks: claudeFallbackPaths() });
  }
}
