import { type ExecFileException, execFile, spawn } from 'node:child_process';
import { createWriteStream, type WriteStream } from 'node:fs';
import { join } from 'node:path';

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

/** The most output one buffered git command may return, so a huge diff cannot exhaust memory. */
export const GIT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export interface GitCommandOptions {
  /** Written to the command's stdin, then stdin is closed. */
  readonly input?: Buffer | string;
  /** Extra variables on top of the filtered environment (`GIT_INDEX_FILE`, an identity). */
  readonly env?: Readonly<Record<string, string>>;
  /** Overrides the runner's timeout for a step known to take longer (hashing a whole folder). */
  readonly timeoutMs?: number;
  /** Exit codes that still count as success (`check-ignore` exits 1 when nothing is ignored). */
  readonly allowExitCodes?: readonly number[];
}

export interface GitToFileOptions {
  /** Stop writing after this many bytes and report the output as truncated. */
  readonly maxBytes: number;
  /** `wx` refuses to open an existing path (or a link someone put there). */
  readonly flags: 'w' | 'wx';
  /** Write into this already open file instead of opening `file` (left open for the caller). */
  readonly fd?: number;
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

/** The git plumbing the proposals run: buffered commands, and commands streamed into a file. */
export interface GitPlumbing {
  run(cwd: string, args: readonly string[], options?: GitCommandOptions): Promise<Buffer>;
  /** Stream stdout into `file`, bounded by `maxBytes`; never holds the whole output in memory. */
  toFile(
    cwd: string,
    args: readonly string[],
    file: string,
    options: GitToFileOptions,
  ): Promise<{ truncated: boolean }>;
}

const subcommandOf = (args: readonly string[]): string =>
  args.find((arg, index) => !arg.startsWith('-') && args[index - 1] !== '-c') ?? 'git';

/**
 * A hooks folder that cannot exist: a path below the running program's own file. Git looks for
 * hooks there, finds none, and so runs no hook from the project or the person's config.
 */
export const NO_HOOKS_PATH = join(process.execPath, 'frisket-no-hooks');

/**
 * Settings on every plumbing call so git runs no program a repository's config names: no
 * file system monitor, and no hooks (reference-transaction, post-index-change and the rest).
 * Filters and textconv never run either, because no call reads files through them: hashing uses
 * `--no-filters`, diffs use `--no-textconv --no-ext-diff`, and nothing checks files out.
 */
export const SAFE_CONFIG: readonly string[] = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  `core.hooksPath=${NO_HOOKS_PATH}`,
];

function failureOf(
  args: readonly string[],
  error: { code?: unknown; killed?: boolean | undefined; message: string },
  timeout: number,
): GitError {
  if (error.code === 'ENOENT')
    return new GitError('git-missing', 'git is not installed or not on PATH');
  const subcommand = subcommandOf(args);
  const failure =
    error.killed === true
      ? new GitError('git-failed', `git ${subcommand} did not finish in ${String(timeout)} ms`)
      : new GitError('git-failed', `git ${subcommand} failed`);
  Object.assign(failure, {
    exitCode: error.code,
    stderr: error.message,
    timedOut: error.killed === true,
  });
  return failure;
}

/**
 * The git plumbing for proposals: no shell (`execFile` and `spawn` hand the program and its
 * arguments to the OS as they are), the same filtered environment as `init`, a timeout and a cap
 * on the output. Failures become a {@link GitError} whose message names the git subcommand only,
 * never a path.
 */
export function createGitPlumbing(options: Omit<GitRunnerOptions, 'execFile'> = {}): GitPlumbing {
  const base = gitEnvironment(options.env ?? process.env);
  const defaultTimeout = options.timeoutMs ?? GIT_TIMEOUT_MS;
  return {
    run: (cwd, args, commandOptions = {}) =>
      new Promise((resolve, reject) => {
        const timeout = commandOptions.timeoutMs ?? defaultTimeout;
        const child = execFile(
          'git',
          [...SAFE_CONFIG, ...args],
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
            if (
              typeof error.code === 'number' &&
              error.killed !== true &&
              (commandOptions.allowExitCodes ?? []).includes(error.code)
            ) {
              resolve(stdout);
              return;
            }
            reject(failureOf(args, error, timeout));
          },
        );
        // A command that exits before reading its input closes the pipe; that is not a failure.
        child.stdin?.on('error', () => undefined);
        child.stdin?.end(commandOptions.input);
      }),

    toFile: (cwd, args, file, fileOptions) =>
      new Promise((resolve, reject) => {
        const timeout = fileOptions.timeoutMs ?? defaultTimeout;
        let output: WriteStream;
        try {
          output =
            fileOptions.fd === undefined
              ? createWriteStream(file, { flags: fileOptions.flags })
              : createWriteStream(file, { fd: fileOptions.fd, autoClose: false });
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        const child = spawn('git', [...SAFE_CONFIG, ...args], {
          cwd,
          env: { ...base, ...fileOptions.env },
          windowsHide: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        let written = 0;
        let truncated = false;
        let killed = false;
        let settled = false;
        const finish = (error: Error | null): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          output.end(() => {
            if (error === null) resolve({ truncated });
            else reject(error);
          });
        };
        const timer = setTimeout(() => {
          killed = true;
          child.kill();
        }, timeout);
        output.on('error', (error) => {
          child.kill();
          finish(error);
        });
        child.stdout.on('data', (chunk: Buffer) => {
          if (truncated) return;
          const room = fileOptions.maxBytes - written;
          if (chunk.length > room) {
            output.write(chunk.subarray(0, room));
            written = fileOptions.maxBytes;
            truncated = true;
            child.kill();
            return;
          }
          written += chunk.length;
          output.write(chunk);
        });
        child.on('error', (error: NodeJS.ErrnoException) => {
          finish(failureOf(args, { code: error.code, message: error.message }, timeout));
        });
        child.on('close', (code) => {
          if (truncated) finish(null);
          else if (killed) finish(failureOf(args, { killed: true, message: 'timeout' }, timeout));
          else if (code === 0) finish(null);
          else finish(failureOf(args, { code, message: `exit ${String(code)}` }, timeout));
        });
      }),
  };
}
