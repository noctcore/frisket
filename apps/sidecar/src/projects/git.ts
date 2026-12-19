import { type ExecFileException, execFile } from 'node:child_process';

/** Runs `git init` in a new project folder. Injected so tests never need git installed. */
export interface GitRunner {
  init(dir: string): Promise<void>;
}

/** Why git could not initialise the folder. */
export class GitError extends Error {
  readonly code: 'git-missing' | 'git-failed';

  constructor(code: 'git-missing' | 'git-failed', message: string) {
    super(message);
    this.code = code;
    this.name = 'GitError';
  }
}

export const GIT_TIMEOUT_MS = 15_000;

/**
 * The variables git needs to find itself, the user's identity config and a temp dir. Everything
 * else (provider keys, tokens, `GIT_DIR` and other `GIT_*` overrides that would point git at a
 * different repository) stays out of the child.
 */
const PASSED_VARIABLES = [
  'PATH',
  'Path',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'SYSTEMROOT',
  'ComSpec',
  'PATHEXT',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'XDG_CONFIG_HOME',
] as const;

export function gitEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of PASSED_VARIABLES) {
    const value = source[name];
    if (value !== undefined) env[name] = value;
  }
  // Never stop to ask for anything: there is no terminal to answer on.
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

export type ExecFile = (
  file: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number; windowsHide: boolean },
) => Promise<void>;

/** The options handed to `child_process.execFile`, exposed so a test can see them. */
export interface SpawnOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeout: number;
  readonly windowsHide: boolean;
  readonly shell: false;
}

/** The slice of `child_process.execFile` the runner calls; the real one by default. */
export type RawExecFile = (
  file: string,
  args: string[],
  options: SpawnOptions,
  callback: (error: ExecFileException | null) => void,
) => unknown;

/**
 * Wrap `child_process.execFile` in a promise, always with `shell: false`: the program and its
 * arguments go to the OS as they are, and nothing is parsed by a shell.
 */
export const execFileWith =
  (raw: RawExecFile): ExecFile =>
  (file, args, options) =>
    new Promise((resolve, reject) => {
      raw(file, [...args], { ...options, shell: false }, (error) => {
        if (error === null) {
          resolve();
          return;
        }
        // Keep only what `init` reads: the errno (a missing git) and whether the timeout killed it.
        const failure: Error & { code: unknown; killed: boolean | undefined } = Object.assign(
          new Error(error.message),
          { code: error.code, killed: error.killed },
        );
        reject(failure);
      });
    });

const nodeExecFile = execFileWith(execFile);

export interface GitRunnerOptions {
  readonly execFile?: ExecFile;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

/**
 * `git init --quiet` with no shell, run in the new folder as its working directory (the path is
 * never part of a command line), with a filtered environment and a timeout. A missing git is `git-missing`; anything else, a timeout
 * included, is `git-failed`.
 */
export function createGitRunner(options: GitRunnerOptions = {}): GitRunner {
  const run = options.execFile ?? nodeExecFile;
  const env = gitEnvironment(options.env ?? process.env);
  const timeout = options.timeoutMs ?? GIT_TIMEOUT_MS;
  return {
    async init(dir) {
      try {
        await run('git', ['init', '--quiet'], { cwd: dir, env, timeout, windowsHide: true });
      } catch (error) {
        const failure = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
        if (failure?.code === 'ENOENT') {
          throw new GitError('git-missing', 'git is not installed or not on PATH');
        }
        if (failure?.killed === true) {
          throw new GitError('git-failed', `git init did not finish in ${String(timeout)} ms`);
        }
        throw new GitError('git-failed', 'git init failed');
      }
    },
  };
}

/** The most output one git command may return, so a huge diff cannot exhaust memory. */
export const GIT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export interface GitCommandOptions {
  /** Written to the command's stdin, then stdin is closed. */
  readonly input?: Buffer | string;
  /** Extra variables on top of the filtered environment (`GIT_INDEX_FILE`, an identity). */
  readonly env?: Readonly<Record<string, string>>;
}

/** Runs one git command in a folder and returns its stdout as bytes. */
export type GitCommand = (
  cwd: string,
  args: readonly string[],
  options?: GitCommandOptions,
) => Promise<Buffer>;

/**
 * A git command runner for the proposal plumbing: no shell (`execFile` hands the program and its
 * arguments to the OS as they are), the same filtered environment as `init`, a timeout and a cap
 * on the output. Failures become a {@link GitError} whose message names the git subcommand only,
 * never a path.
 */
export function createGitCommand(options: Omit<GitRunnerOptions, 'execFile'> = {}): GitCommand {
  const base = gitEnvironment(options.env ?? process.env);
  const timeout = options.timeoutMs ?? GIT_TIMEOUT_MS;
  return (cwd, args, commandOptions = {}) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        'git',
        [...args],
        {
          cwd,
          env: { ...base, ...commandOptions.env },
          timeout,
          windowsHide: true,
          shell: false,
          encoding: 'buffer',
          maxBuffer: GIT_MAX_OUTPUT_BYTES,
        },
        (error, stdout) => {
          if (error === null) {
            resolve(stdout);
            return;
          }
          const subcommand = args.find((arg) => !arg.startsWith('-')) ?? 'git';
          if (error.code === 'ENOENT') {
            reject(new GitError('git-missing', 'git is not installed or not on PATH'));
            return;
          }
          const failure = new GitError('git-failed', `git ${subcommand} failed`);
          Object.assign(failure, { exitCode: error.code, stderr: error.message });
          reject(failure);
        },
      );
      if (commandOptions.input === undefined) {
        child.stdin?.end();
      } else {
        child.stdin?.end(commandOptions.input);
      }
    });
}
