import { type ExecFileException, execFile } from 'node:child_process';
import { homedir } from 'node:os';

import type { ToolDetection, ToolId } from '@frisket/contracts';
import { findExecutable, resolveInvocation } from '@frisket/providers';

import { gitEnvironment } from '../projects/git.ts';

export const TOOL_TIMEOUT_MS = 5_000;
export const TOOL_OUTPUT_MAX_BYTES = 16_384;

const TOOLS: readonly { readonly toolId: ToolId; readonly displayName: string }[] = [
  { toolId: 'node', displayName: 'Node' },
  { toolId: 'bun', displayName: 'Bun' },
  { toolId: 'git', displayName: 'Git' },
];

/** The options handed to `child_process.execFile`, exposed so a test can see them. */
export interface ToolSpawnOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeout: number;
  readonly maxBuffer: number;
  readonly windowsHide: boolean;
  readonly windowsVerbatimArguments: boolean;
  readonly shell: false;
}

/** The slice of `child_process.execFile` the check calls; the real one by default. */
export type RawExecFile = (
  file: string,
  args: string[],
  options: ToolSpawnOptions,
  callback: (error: ExecFileException | null, stdout: string) => void,
) => unknown;

export interface ToolchainDeps {
  readonly execFile?: RawExecFile;
  /** The absolute path of a tool on PATH, or null. */
  readonly find?: (name: string) => string | null;
  /** The variables the lookup and the child start from; the process's own by default. */
  readonly environment?: NodeJS.ProcessEnv;
  /** A folder with nothing in it for the tool to find, never the app's own folder. */
  readonly cwd?: string;
  readonly platform?: NodeJS.Platform;
}

/** The version number in a tool's output, such as `v22.1.0`, `1.3.5` or `git version 2.45.1`. */
export function parseVersion(output: string): string | undefined {
  return /\d+(?:\.\d+)+/.exec(output)?.[0];
}

/**
 * Which of Node, Bun and Git are installed, and their versions. Each tool is found on PATH as an
 * absolute path (relative PATH entries are skipped, and the current folder is never searched, so
 * a program planted next to the app cannot run) and run with `--version`: no shell, a filtered
 * environment, a neutral working folder and a timeout. A Windows `.cmd` shim goes through the
 * escaped `cmd.exe` route. Never throws; a tool that does not answer is not installed. Requests
 * that overlap share one check.
 */
export function createToolchainDetector(deps: ToolchainDeps = {}): () => Promise<ToolDetection[]> {
  const run: RawExecFile = deps.execFile ?? execFile;
  const source = deps.environment ?? process.env;
  const platform = deps.platform ?? process.platform;
  const childEnvironment = gitEnvironment(source);
  const find =
    deps.find ??
    ((name: string) => findExecutable(name, { env: source, platform, skipRelative: true }));

  const versionOf = (program: string): Promise<string | null> =>
    new Promise((resolve) => {
      let invocation;
      try {
        invocation = resolveInvocation(program, ['--version'], platform, source);
      } catch {
        resolve(null);
        return;
      }
      run(
        invocation.file,
        invocation.args,
        {
          cwd: deps.cwd ?? homedir(),
          env: childEnvironment,
          timeout: TOOL_TIMEOUT_MS,
          maxBuffer: TOOL_OUTPUT_MAX_BYTES,
          windowsHide: true,
          windowsVerbatimArguments: invocation.verbatim,
          shell: false,
        },
        (error, stdout) => {
          resolve(error === null ? stdout : null);
        },
      );
    });

  const detectOne = async ({
    toolId,
    displayName,
  }: (typeof TOOLS)[number]): Promise<ToolDetection> => {
    const program = find(toolId);
    const output = program === null ? null : await versionOf(program).catch(() => null);
    if (output === null) return { toolId, displayName, installed: false };
    const version = parseVersion(output);
    return version === undefined
      ? { toolId, displayName, installed: true }
      : { toolId, displayName, installed: true, version };
  };

  let inflight: Promise<ToolDetection[]> | null = null;
  return () => {
    inflight ??= Promise.all(TOOLS.map(detectOne)).finally(() => {
      inflight = null;
    });
    return inflight;
  };
}
