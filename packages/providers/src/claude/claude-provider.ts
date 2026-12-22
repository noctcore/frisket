import type {
  ModelDescriptor,
  PathOverrideIssue,
  ProviderCapabilities,
  ProviderDetection,
} from '@frisket/contracts';

import { AgentProvider, type DetectOptions } from '../agent-provider.ts';
import { ProviderError } from '../errors.ts';
import { type CommandRunner, nodeCommandRunner } from '../process/command-runner.ts';
import { checkExecutable } from '../process/check-executable.ts';
import { findExecutable, isFile } from '../process/find-executable.ts';
import { buildSubprocessEnv } from '../process/subprocess-env.ts';
import type { ProviderSession, SessionOptions } from '../provider-session.ts';
import { type Launch, resolveLaunch } from '../process/windows-shim.ts';
import { ClaudeSession, type QueryFn } from './claude-session.ts';
import { claudeFallbackPaths, detectClaude } from './detect.ts';
import { query } from './sdk.ts';
import { prepareUserSkills } from './user-skills.ts';

export interface ClaudeProviderDeps {
  readonly runner?: CommandRunner;
  /** Returns the `claude` executable path, or null when it is not installed. */
  readonly locate?: () => string | null;
  readonly query?: QueryFn;
  readonly env?: NodeJS.ProcessEnv;
  /** Turns the located CLI into what the SDK can spawn (resolves Windows npm shims). */
  readonly resolveLaunch?: (executable: string) => Launch | null;
  /**
   * The API key opt-in from the app settings, read each time a CLI process starts so a change
   * applies without a restart. `FRISKET_ALLOW_API_KEY` wins when it is set. Off when omitted.
   */
  readonly allowApiKey?: () => boolean;
  /**
   * The CLI path override from the app settings, read on every detect and session start, or null
   * to search. `FRISKET_CLAUDE_PATH` wins when it is set. A path that fails `checkExecutable` is
   * not used: the provider keeps the last path that worked and reports `pathOverrideIssue`.
   */
  readonly claudePath?: () => string | null;
  /**
   * Frisket's own folder to build the installed-skills plugin in. Without it sessions get no
   * skills. The person's `~/.claude/skills` (or under `CLAUDE_CONFIG_DIR`) is only read.
   */
  readonly userSkillsCacheDir?: string;
  /** Told why a turn got no skills when loading them failed. */
  readonly log?: (message: string) => void;
  /** Validates an override before use. For tests; the real check reads the file system. */
  readonly checkExecutable?: typeof checkExecutable;
}

/** Which executable to use, and why the override was not, when it was not. */
interface ExecutableChoice {
  readonly locate: () => string | null;
  readonly issue?: PathOverrideIssue;
}

/** Env override for the CLI path, for machines where `claude` lives somewhere unusual. */
export const CLAUDE_PATH_ENV = 'FRISKET_CLAUDE_PATH';

/**
 * Forwarding `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` to the CLI is off by default, so a key
 * in the shell never overrides the subscription login and bills the API. The `allowApiKey`
 * setting turns it on; this variable, when set to anything, overrides the setting: `1` allows,
 * any other value refuses.
 */
export const ALLOW_API_KEY_ENV = 'FRISKET_ALLOW_API_KEY';

/** Whether to forward API credentials: the env variable when set, else the setting. */
export function apiKeyAllowed(env: NodeJS.ProcessEnv, setting: boolean): boolean {
  const value = env[ALLOW_API_KEY_ENV];
  if (value !== undefined && value.length > 0) return value === '1';
  return setting;
}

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
  private readonly allowApiKey: () => boolean;
  private readonly claudePath: () => string | null;
  private readonly check: typeof checkExecutable;
  private readonly userSkillsCacheDir: string | null;
  private readonly log: ((message: string) => void) | undefined;
  private executablePath: string | null = null;

  constructor(deps: ClaudeProviderDeps = {}) {
    super();
    this.env = deps.env ?? process.env;
    this.runner = deps.runner ?? nodeCommandRunner;
    this.queryFn = deps.query ?? query;
    this.locate = deps.locate ?? (() => this.locateDefault());
    this.resolveLaunch = deps.resolveLaunch ?? ((executable) => resolveLaunch(executable));
    this.allowApiKey = deps.allowApiKey ?? (() => false);
    this.claudePath = deps.claudePath ?? (() => null);
    this.check = deps.checkExecutable ?? checkExecutable;
    this.userSkillsCacheDir = deps.userSkillsCacheDir ?? null;
    this.log = deps.log;
  }

  /**
   * With `candidatePath`, detects with that path without remembering it, so Settings can test a
   * path before saving it. A candidate that fails the check reports why, alongside the detection
   * of the path still in use.
   */
  override async detect(options: DetectOptions = {}): Promise<ProviderDetection> {
    const candidate = options.candidatePath;
    const choice = this.chooseExecutable(candidate);
    const detection = await detectClaude({
      runner: this.runner,
      locate: choice.locate,
      env: this.subprocessEnv(),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (candidate === undefined) this.executablePath = detection.executablePath ?? null;
    return choice.issue === undefined
      ? detection
      : { ...detection, pathOverrideIssue: choice.issue };
  }

  override capabilities(): ProviderCapabilities {
    return {
      streaming: true,
      interrupt: true,
      resume: true,
      fileEdits: true,
      costReporting: true,
      images: true,
      permissions: true,
      switchModel: true,
    };
  }

  override listModels(): Promise<ModelDescriptor[]> {
    return Promise.resolve([...MODELS]);
  }

  protected override createSession(id: string, options: SessionOptions): ProviderSession {
    // Chosen again here so a saved override applies to the next session without a re-detect.
    const executablePath = this.chooseExecutable().locate();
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
      env: this.subprocessEnv(),
      userSkills: () => this.userSkillsPlugin(),
      canSwitchModel: this.capabilities().switchModel,
    });
  }

  private userSkillsPlugin(): Promise<string | null> {
    const cacheDir = this.userSkillsCacheDir;
    if (cacheDir === null) return Promise.resolve(null);
    return prepareUserSkills({
      env: this.env,
      cacheDir,
      ...(this.log === undefined ? {} : { log: this.log }),
    });
  }

  private subprocessEnv(): Record<string, string> {
    return buildSubprocessEnv(this.env, {
      allowApiCredentials: apiKeyAllowed(this.env, this.allowApiKey()),
    });
  }

  /**
   * The override (a candidate under test, else the saved one) when it passes the check. When it
   * does not, the last path that worked, else the usual search, so a bad override never takes a
   * working CLI away. The env variable wins over both.
   */
  private chooseExecutable(candidate?: string): ExecutableChoice {
    const requested = candidate ?? this.claudePath();
    if (requested === null) return { locate: this.locate };
    const envOverride = this.env[CLAUDE_PATH_ENV];
    if (envOverride !== undefined && envOverride.length > 0) {
      return { locate: this.locate, issue: 'env-override' };
    }
    const checked = this.check(requested, { env: this.env });
    if (checked.ok) return { locate: () => checked.path };
    const previous = this.executablePath;
    return {
      locate: previous === null ? this.locate : () => previous,
      issue: checked.issue,
    };
  }

  private locateDefault(): string | null {
    const override = this.env[CLAUDE_PATH_ENV];
    if (override !== undefined && override.length > 0) return isFile(override) ? override : null;
    return findExecutable('claude', { env: this.env, fallbacks: claudeFallbackPaths() });
  }
}
