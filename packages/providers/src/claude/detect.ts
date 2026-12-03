import { homedir } from 'node:os';
import { join } from 'node:path';

import type { AuthState, ProviderDetection } from '@frisket/contracts';

import type { CommandRunner } from '../process/command-runner.ts';

/**
 * The oldest `claude` CLI this provider is tested against. Older CLIs still run, with a warning:
 * the Agent SDK and the CLI move together and a far older CLI fails in confusing ways mid-turn.
 */
export const MIN_CLAUDE_CLI_VERSION = '2.1.0';

export function parseCliVersion(output: string): string | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(output);
  return match === null ? null : `${match[1] ?? '0'}.${match[2] ?? '0'}.${match[3] ?? '0'}`;
}

export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

/**
 * Read `claude auth status --json`. Only the login state and its method are kept: the output
 * also names the account, which never leaves this function.
 */
export function parseAuthStatus(stdout: string): { auth: AuthState; authMethod?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { auth: 'unknown' };
  }
  if (typeof parsed !== 'object' || parsed === null) return { auth: 'unknown' };
  const record = parsed as Record<string, unknown>;
  if (typeof record.loggedIn !== 'boolean') return { auth: 'unknown' };
  const auth: AuthState = record.loggedIn ? 'logged-in' : 'logged-out';
  return typeof record.authMethod === 'string' && record.loggedIn
    ? { auth, authMethod: record.authMethod }
    : { auth };
}

/** Where the official installers put `claude` when it is not on PATH. */
export function claudeFallbackPaths(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string[] {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA;
    return [
      join(home, '.local', 'bin', 'claude.exe'),
      ...(local === undefined ? [] : [join(local, 'Programs', 'claude', 'claude.exe')]),
    ];
  }
  return [
    join(home, '.local', 'bin', 'claude'),
    join(home, '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ];
}

export interface DetectClaudeDeps {
  readonly runner: CommandRunner;
  readonly locate: () => string | null;
  readonly signal?: AbortSignal;
  /** The environment the CLI runs with, the same one sessions get. */
  readonly env?: Record<string, string>;
}

const DISPLAY_NAME = 'Claude';

export async function detectClaude(deps: DetectClaudeDeps): Promise<ProviderDetection> {
  const base = { providerId: 'claude', displayName: DISPLAY_NAME } as const;
  const executablePath = deps.locate();
  if (executablePath === null) {
    return {
      ...base,
      installed: false,
      auth: 'unknown',
      problems: ['The claude CLI was not found on PATH or in the usual install locations.'],
    };
  }
  const runOptions = {
    ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    ...(deps.env === undefined ? {} : { env: deps.env }),
  };
  const [versionRun, authRun] = await Promise.all([
    deps.runner(executablePath, ['--version'], runOptions),
    deps.runner(executablePath, ['auth', 'status', '--json'], runOptions),
  ]);
  const problems: string[] = [];
  const version = versionRun.exitCode === 0 ? parseCliVersion(versionRun.stdout) : null;
  if (version === null) {
    problems.push(`Could not read the claude CLI version (${versionRun.failure ?? 'no output'}).`);
  } else if (compareVersions(version, MIN_CLAUDE_CLI_VERSION) < 0) {
    problems.push(
      `claude ${version} is older than ${MIN_CLAUDE_CLI_VERSION}; update it with \`claude update\`.`,
    );
  }
  const status = parseAuthStatus(authRun.stdout);
  if (status.auth === 'unknown') {
    problems.push('Could not read the login state from `claude auth status`.');
  } else if (status.auth === 'logged-out') {
    problems.push('The claude CLI is not signed in. Run `claude` once and sign in.');
  }
  return {
    ...base,
    installed: true,
    executablePath,
    ...(version === null ? {} : { version }),
    ...status,
    problems,
  };
}
