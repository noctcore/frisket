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

const nodeExecFile: ExecFile = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { ...options, shell: false }, (error: ExecFileException | null) => {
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

export interface GitRunnerOptions {
  readonly execFile?: ExecFile;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

/**
 * `git init --quiet` with no shell (the folder path is an argument, never parsed by a shell), a
 * filtered environment and a timeout. A missing git is `git-missing`; anything else, a timeout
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
