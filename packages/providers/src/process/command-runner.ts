import { execFile } from 'node:child_process';
import { win32 } from 'node:path';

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

/** Characters cmd.exe treats specially outside quotes; each is escaped with a caret. */
const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/**
 * Escape the inside of a quoted argument in one linear pass: a run of backslashes is doubled when
 * a double quote follows it (the quote then becomes `\"`) or when it ends the argument, and kept
 * as it is anywhere else. Regex backtracking on long backslash runs is avoided on purpose.
 */
function quoteForProgram(arg: string): string {
  let out = '';
  let run = 0;
  for (const char of arg) {
    if (char === '\\') {
      run += 1;
      continue;
    }
    out += char === '"' ? `${'\\'.repeat(run * 2)}\\"` : `${'\\'.repeat(run)}${char}`;
    run = 0;
  }
  return out + '\\'.repeat(run * 2);
}

/**
 * Quote one argument for a program run through cmd.exe. Quotes and the backslashes before them
 * are escaped for the program's own parser, then every cmd metacharacter is escaped twice: once
 * for the cmd.exe line Frisket builds, and once more because a `.cmd` shim expands `%*` and cmd
 * parses that line again.
 */
export function escapeCmdArgument(arg: string): string {
  const forProgram = `"${quoteForProgram(arg)}"`;
  return forProgram.replace(CMD_META, '^$1').replace(CMD_META, '^$1');
}

export interface Invocation {
  readonly file: string;
  readonly args: string[];
  /** Pass the arguments to Windows as written, with no extra quoting by Node. */
  readonly verbatim: boolean;
}

/**
 * Windows cannot execute a `.cmd` or `.bat` shim directly without a shell. Route it through
 * `cmd.exe /d /s /c "<line>"`, the form Node itself uses. With `/s`, cmd strips the first and
 * last quote of the line, so the program path keeps its own quotes (a path such as
 * `C:\\Users\\John Doe\\R&D\\claude.cmd` stays one token and `&` stays literal) and every
 * argument is escaped by {@link escapeCmdArgument}. A `%` in the program path itself would still
 * expand inside those quotes, so such a shim is refused (the path override check refuses it first).
 * An argument with a CR or LF is refused too: cmd.exe ends a `/c` line at a line feed, so the rest
 * would be dropped or run differently. Without a shell no such rule applies, so the other path
 * passes arguments through untouched.
 */
export function resolveInvocation(
  program: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
): Invocation {
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(program)) {
    if (program.includes('%')) {
      throw new Error('A .cmd or .bat path with % cannot run safely through cmd.exe.');
    }
    if (args.some((argument) => /[\r\n]/.test(argument))) {
      throw new Error('An argument with a line break cannot run safely through cmd.exe.');
    }
    const line = [`"${program}"`, ...args.map(escapeCmdArgument)].join(' ');
    // cmd.exe by its full path: a bare name would be searched for in the current folder first.
    // `/v:off` keeps delayed expansion off even when the registry turns it on.
    const root = environment.SystemRoot ?? environment.SYSTEMROOT ?? 'C:\\Windows';
    const cmd = win32.join(root, 'System32', 'cmd.exe');
    return { file: cmd, args: ['/d', '/s', '/v:off', '/c', `"${line}"`], verbatim: true };
  }
  return { file: program, args: [...args], verbatim: false };
}

/** A runner for `platform`; a program that cannot run safely there fails without spawning. */
export function createCommandRunner(platform: NodeJS.Platform = process.platform): CommandRunner {
  return (program, args, options = {}) => runProgram(program, args, options, platform);
}

export const nodeCommandRunner: CommandRunner = createCommandRunner();

const runProgram = (
  program: string,
  args: readonly string[],
  options: RunOptions,
  platform: NodeJS.Platform,
): Promise<CommandResult> => {
  let invocation: Invocation;
  try {
    invocation = resolveInvocation(program, args, platform);
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error);
    return Promise.resolve({ exitCode: null, stdout: '', stderr: '', failure });
  }
  return new Promise((resolve) => {
    execFile(
      invocation.file,
      invocation.args,
      {
        timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        windowsHide: true,
        windowsVerbatimArguments: invocation.verbatim,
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
