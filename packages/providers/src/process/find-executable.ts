import { statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

export interface FindExecutableOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  /** Extra absolute candidates tried after PATH, such as known install locations. */
  readonly fallbacks?: readonly string[];
  /** Ignore relative PATH entries (such as `.`), which would resolve against the current folder. */
  readonly skipRelative?: boolean;
  readonly isFile?: (path: string) => boolean;
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Find an executable the way a shell would, without spawning one: walk PATH (with PATHEXT on
 * Windows, where `claude` may be `claude.exe` or an npm `claude.cmd` shim), then the fallbacks.
 */
export function findExecutable(name: string, options: FindExecutableOptions = {}): string | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const exists = options.isFile ?? isFile;
  const windows = platform === 'win32';
  const pathValue = (windows ? (env.Path ?? env.PATH) : env.PATH) ?? '';
  const separator = windows ? ';' : delimiter;
  const extensions = windows
    ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((ext) => ext.length > 0)
    : [''];
  for (const dir of pathValue.split(separator)) {
    if (dir.length === 0 || (options.skipRelative === true && !isAbsolute(dir))) continue;
    for (const ext of extensions) {
      const candidate = join(dir, `${name}${ext.toLowerCase()}`);
      if (exists(candidate)) return candidate;
    }
  }
  return options.fallbacks?.find((candidate) => exists(candidate)) ?? null;
}
