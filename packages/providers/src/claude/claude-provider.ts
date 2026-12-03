import type { ModelDescriptor, ProviderCapabilities, ProviderDetection } from '@frisket/contracts';

import { AgentProvider, type DetectOptions } from '../agent-provider.ts';
import { ProviderError } from '../errors.ts';
import { type CommandRunner, nodeCommandRunner } from '../process/command-runner.ts';
import { findExecutable, isFile } from '../process/find-executable.ts';
import type { ProviderSession, SessionOptions } from '../provider-session.ts';
import { ClaudeSession, type QueryFn } from './claude-session.ts';
import { claudeFallbackPaths, detectClaude } from './detect.ts';
import { query } from './sdk.ts';

export interface ClaudeProviderDeps {
  readonly runner?: CommandRunner;
  /** Returns the `claude` executable path, or null when it is not installed. */
  readonly locate?: () => string | null;
  readonly query?: QueryFn;
  readonly env?: NodeJS.ProcessEnv;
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
  private executablePath: string | null = null;

  constructor(deps: ClaudeProviderDeps = {}) {
    super();
    this.env = deps.env ?? process.env;
    this.runner = deps.runner ?? nodeCommandRunner;
    this.queryFn = deps.query ?? query;
    this.locate = deps.locate ?? (() => this.locateDefault());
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
    return new ClaudeSession({
      id,
      providerId: this.id,
      options,
      executablePath,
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
