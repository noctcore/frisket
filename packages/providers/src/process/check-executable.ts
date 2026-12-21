import { accessSync, constants, realpathSync, statSync } from 'node:fs';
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
  /** The real path, symlinks and mapped drives resolved (Windows only); null on failure. For tests. */
  readonly realpath?: (path: string) => string | null;
}

/** The extensions Windows runs an override with: a program, or a shim through cmd.exe. */
const RUNNABLE_EXTENSIONS = ['.exe', '.cmd', '.bat', '.com'];

/**
 * A UNC or device path (`\\server\share`, `//server/share`, `\\?\...`, `\\.\...`) or the NT
 * prefix `\??\`.
 */
export function isNetworkShape(path: string): boolean {
  return /^[\\/]{2}/.test(path) || path.startsWith('\\??\\');
}

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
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
 * the PATH lookup resolves `claude` to `claude.exe` or a `claude.cmd` shim. The check is not
 * atomic with the later spawn (a file swapped in between still runs); see ARCHITECTURE.md.
 */
export function checkExecutable(
  path: string,
  options: CheckExecutableOptions = {},
): ExecutableCheck {
  const platform = options.platform ?? process.platform;
  if (platform === 'win32') return checkWindowsExecutable(path, options);
  if (!posix.isAbsolute(path)) return { ok: false, issue: 'not-absolute' };
  const found = (options.stat ?? statOrNull)(path);
  if (found === null) return { ok: false, issue: 'not-found' };
  if (!found.isFile()) return { ok: false, issue: 'not-a-file' };
  if (!(options.canExecute ?? canExecuteFile)(path)) return { ok: false, issue: 'not-executable' };
  return { ok: true, path };
}

/**
 * The Windows rules. A network path is refused before anything touches it: a stat or a run makes
 * Windows connect over SMB and offer the person's credentials (v0.1 refuses network locations, as
 * it does for projects). A mapped drive only shows as network once resolved, so the real path of
 * the file found is checked too, and a file whose real path cannot be resolved is refused. The
 * check and the later spawn are not atomic: a file swapped in between runs, which the residual
 * risk in ARCHITECTURE.md covers.
 */
function checkWindowsExecutable(path: string, options: CheckExecutableOptions): ExecutableCheck {
  if (isNetworkShape(path)) return { ok: false, issue: 'network-path' };
  if (!win32.isAbsolute(path)) return { ok: false, issue: 'not-absolute' };
  // Both map to not-executable, the "Frisket will not run this file" issue: cmd.exe expands `%`
  // inside the quoted program path of a .cmd or .bat shim, and a file without a runnable
  // extension (such as the extensionless shell script npm installs beside claude.cmd) cannot be
  // started by Windows at all.
  if (path.includes('%')) return { ok: false, issue: 'not-executable' };
  const extension = extname(path).toLowerCase();
  if (extension !== '' && !RUNNABLE_EXTENSIONS.includes(extension)) {
    return { ok: false, issue: 'not-executable' };
  }
  const stat = options.stat ?? statOrNull;
  const pathExt = (options.env ?? process.env).PATHEXT ?? '.COM;.EXE;.BAT;.CMD';
  const candidates =
    extension === ''
      ? pathExt
          .split(';')
          .map((ext) => ext.toLowerCase())
          .filter((ext) => RUNNABLE_EXTENSIONS.includes(ext))
          .map((ext) => `${path}${ext}`)
      : [path];
  for (const candidate of candidates) {
    const found = stat(candidate);
    if (found?.isFile() !== true) continue;
    const real = (options.realpath ?? realpathOrNull)(candidate);
    // Fail closed: a file that stats but does not resolve (a WebDAV or WinFsp drive) cannot be
    // shown to be on this computer, so it is treated as a network location.
    if (real === null || isNetworkShape(real)) return { ok: false, issue: 'network-path' };
    return { ok: true, path: candidate };
  }
  // Nothing runnable: say why the typed path itself is no good, when something is there.
  const bare = stat(path);
  if (bare === null) return { ok: false, issue: 'not-found' };
  return { ok: false, issue: bare.isFile() ? 'not-executable' : 'not-a-file' };
}
