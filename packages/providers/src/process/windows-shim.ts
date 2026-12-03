import { readFileSync } from 'node:fs';
import { posix, win32 } from 'node:path';

/** How the Agent SDK should start the CLI. */
export interface Launch {
  /** Passed as `pathToClaudeCodeExecutable`. */
  readonly path: string;
  /** Set when `path` is a script the SDK must run with this runtime instead of executing it. */
  readonly runtime: 'node' | null;
}

export interface ResolveLaunchOptions {
  readonly platform?: NodeJS.Platform;
  /** Reads a shim's text, or returns null when it cannot. Injected for tests. */
  readonly read?: (path: string) => string | null;
}

/** A target inside an npm cmd-shim, written relative to the shim's folder: `"%dp0%\...\cli.js"`. */
const SHIM_TARGET = /"%~?dp0%?\\([^"]+\.(?:exe|js|mjs))"/gi;

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The Agent SDK starts the CLI with a plain `spawn` and no shell, and Windows refuses to spawn a
 * `.cmd` or `.bat` file that way. An npm install puts exactly such a shim on PATH, so on Windows
 * the shim is read and its real target used instead: the native `claude.exe` it wraps, or the
 * `cli.js` it runs with node. Returns null when a shim cannot be resolved; the caller reports it.
 */
export function resolveLaunch(
  executable: string,
  options: ResolveLaunchOptions = {},
): Launch | null {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(executable)) {
    return { path: executable, runtime: null };
  }
  const text = (options.read ?? readText)(executable);
  if (text === null) return null;
  const targets = [...text.matchAll(SHIM_TARGET)].map((match) => match[1] ?? '');
  const target = targets.at(-1);
  if (target === undefined || target.length === 0) return null;
  const path = win32.join(win32.dirname(executable), target);
  return { path, runtime: posix.extname(target.toLowerCase()) === '.exe' ? null : 'node' };
}
