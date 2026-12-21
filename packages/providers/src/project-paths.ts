import { isAbsolute, relative, resolve, sep } from 'node:path';

/** Folders whose files run as code through git or hold Frisket's own state: never pre-approved. */
export const PROTECTED_FOLDERS = new Set(['.git', '.frisket']);

/**
 * A path segment as Windows resolves it: no `:stream` suffix, no trailing dots or spaces, lower
 * case. `.git::$INDEX_ALLOCATION`, `.git.` and `.GIT ` all name `.git` there.
 */
function windowsName(segment: string): string {
  const colon = segment.indexOf(':');
  const base = colon === -1 ? segment : segment.slice(0, colon);
  // Trimmed by hand: a `[. ]+$` pattern backtracks on long runs of spaces in the middle.
  let end = base.length;
  while (end > 0 && (base[end - 1] === '.' || base[end - 1] === ' ')) end -= 1;
  return base.slice(0, end).toLowerCase();
}

/** An 8.3 short name such as `GIT~1` or `FRISKE~1`: it could name any folder, so it asks. */
const SHORT_NAME = /~\d+$/;

/**
 * True when `path` may name a `.git` or `.frisket` folder or something inside one, judged by its
 * text the way git judges `.git` on NTFS: per segment, a stream suffix and trailing dots and
 * spaces are dropped before comparing without case, and any 8.3 short name counts. A drive
 * letter (`C:`) is not a segment that can match.
 */
export function isProtectedPath(path: string, root?: string): boolean {
  // Inside the project only the part below its root is judged: a project kept under a folder
  // such as `old~2` must not make every call ask.
  const judged =
    root !== undefined && isInsideFolder(root, path)
      ? relative(resolve(root), resolve(root, path))
      : path;
  return judged.split(/[\\/]/).some((segment) => {
    if (/^[a-z]:$/i.test(segment)) return false;
    const name = windowsName(segment);
    return PROTECTED_FOLDERS.has(name) || SHORT_NAME.test(name);
  });
}

/**
 * True when `path` (absolute, or relative to `root`) is `root` itself or inside it. The check is
 * lexical: a symlink inside `root` that points outside it is not detected. Any path that starts
 * with `~` (`~`, `~/x`, `~\x`, `~user/x`) counts as outside, because the CLI expands it to a home
 * folder while a plain resolve would put it under `root`.
 */
export function isInsideFolder(root: string, path: string): boolean {
  if (path.startsWith('~')) return false;
  const rel = relative(resolve(root), resolve(root, path));
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * File names the dev server or the package tooling reads and runs: editing one runs code at the
 * next restart or install, so it asks in every mode but `dont-ask`. Compared in lower case.
 */
const TOOLING_FILE =
  /^(vite\.config\..+|package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lock.*|tsconfig.*\.json|\.npmrc|postcss\.config\..+|tailwind\.config\..+)$/;

/**
 * True when `path` (absolute, or relative to `root`) inside the project names a tooling file at
 * any depth, or anything under `app/frisket/`. Segments are read the way Windows reads them (no
 * case, no trailing dots or spaces, no stream suffix), and an 8.3 short name counts, because it
 * could be any of them.
 */
export function isToolingPath(path: string, root: string): boolean {
  if (!isInsideFolder(root, path)) return false;
  const segments = relative(resolve(root), resolve(root, path))
    .split(/[\\/]/)
    .filter((segment) => segment !== '')
    .map(windowsName);
  const last = segments.at(-1);
  if (last === undefined) return false;
  if (segments[0] === 'app' && segments[1] === 'frisket' && segments.length > 2) return true;
  return TOOLING_FILE.test(last) || segments.some((segment) => SHORT_NAME.test(segment));
}
