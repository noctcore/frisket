import { accessSync, constants, statSync } from 'node:fs';
import { extname, posix, win32 } from 'node:path';

import type { PathOverrideIssue } from '@frisket/contracts';

/** Why a path cannot be used as an executable; `env-override` is the caller's to decide. */
export type ExecutablePathIssue = Exclude<PathOverrideIssue, 'env-override'>;

export type ExecutableCheck =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly issue: ExecutablePathIssue };

export interface CheckExecutableOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  /** `stat` that follows symlinks; null when nothing is there. For tests. */
  readonly stat?: (path: string) => { isFile(): boolean } | null;
  /** Whether the file may be executed (POSIX only). For tests. */
  readonly canExecute?: (path: string) => boolean;
}

function statOrNull(path: string): { isFile(): boolean } | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function canExecuteFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check a person-supplied executable path before anything runs it: absolute, present, a regular
 * file once symlinks are followed (so a link to a directory fails), and executable on macOS and
 * Linux. On Windows a path with no extension is tried with each PATHEXT extension, the same way
 * the PATH lookup resolves `claude` to `claude.exe` or a `claude.cmd` shim.
 */
export function checkExecutable(
  path: string,
  options: CheckExecutableOptions = {},
): ExecutableCheck {
  const platform = options.platform ?? process.platform;
  const stat = options.stat ?? statOrNull;
  const canExecute = options.canExecute ?? canExecuteFile;
  const windows = platform === 'win32';
  const isAbsolute = windows ? win32.isAbsolute(path) : posix.isAbsolute(path);
  if (!isAbsolute) return { ok: false, issue: 'not-absolute' };

  const env = options.env ?? process.env;
  const extensions =
    windows && extname(path) === ''
      ? (env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .filter((ext) => ext.length > 0)
          .map((ext) => ext.toLowerCase())
      : [];
  const candidates = [path, ...extensions.map((ext) => `${path}${ext}`)];

  let foundNonFile = false;
  for (const candidate of candidates) {
    const found = stat(candidate);
    if (found === null) continue;
    if (!found.isFile()) {
      foundNonFile = true;
      continue;
    }
    if (!windows && !canExecute(candidate)) return { ok: false, issue: 'not-executable' };
    return { ok: true, path: candidate };
  }
  return { ok: false, issue: foundNonFile ? 'not-a-file' : 'not-found' };
}
