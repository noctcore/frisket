import { execFile } from 'node:child_process';

export interface CommandResult {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Set when the command could not start or was killed by the timeout or the signal. */
  readonly failure?: string;
}

export interface RunOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly env?: NodeJS.ProcessEnv;
}

/** Runs a program with fixed arguments and no shell. Injected so detection is testable. */
export type CommandRunner = (
  program: string,
  args: readonly string[],
  options?: RunOptions,
) => Promise<CommandResult>;

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Windows cannot execute a `.cmd` or `.bat` shim directly without a shell. Route it through
 * `cmd.exe /d /s /c` with the arguments the caller fixed; none of them come from user input.
 */
export function resolveInvocation(
  program: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[] } {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(program)) {
    return { file: 'cmd.exe', args: ['/d', '/s', '/c', `"${program}"`, ...args] };
  }
  return { file: program, args: [...args] };
}

export const nodeCommandRunner: CommandRunner = (program, args, options = {}) => {
  const invocation = resolveInvocation(program, args);
  return new Promise((resolve) => {
    execFile(
      invocation.file,
      invocation.args,
      {
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        windowsHide: true,
        windowsVerbatimArguments: invocation.file === 'cmd.exe',
        maxBuffer: 1024 * 1024,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.env === undefined ? {} : { env: options.env }),
      },
      (error, stdout, stderr) => {
        const exitCode = error === null ? 0 : typeof error.code === 'number' ? error.code : null;
        resolve({
          exitCode,
          stdout,
          stderr,
          ...(error !== null && exitCode === null ? { failure: error.message } : {}),
        });
      },
    );
  });
};
