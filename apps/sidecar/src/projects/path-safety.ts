import { type PlatformPath, posix, win32 } from 'node:path';

/**
 * Path rules for project folders, written against an injected `node:path` flavour so the same
 * functions run on POSIX paths and on Windows drive and UNC paths in tests on any OS.
 */
export interface PathRules {
  readonly path: PlatformPath;
  /** Compare paths ignoring case: Windows, and macOS on its default case-insensitive volume. */
  readonly caseInsensitive: boolean;
}

export function pathRulesFor(platform: NodeJS.Platform): PathRules {
  if (platform === 'win32') return { path: win32, caseInsensitive: true };
  return { path: posix, caseInsensitive: platform === 'darwin' };
}

/** The resolved path in the form two paths are compared in: no trailing separator, case folded when needed. */
function comparable(rules: PathRules, value: string): string {
  const resolved = rules.path.resolve(value);
  const root = rules.path.parse(resolved).root;
  // `resolve` keeps the trailing separator only on a root, which must keep it.
  const trimmed =
    resolved.length > root.length && resolved.endsWith(rules.path.sep)
      ? resolved.slice(0, -rules.path.sep.length)
      : resolved;
  return rules.caseInsensitive ? trimmed.toLowerCase() : trimmed;
}

export function isSamePath(rules: PathRules, a: string, b: string): boolean {
  return comparable(rules, a) === comparable(rules, b);
}

/** True when `child` is `parent` itself or anywhere below it. */
export function isSameOrInside(rules: PathRules, child: string, parent: string): boolean {
  const c = comparable(rules, child);
  const p = comparable(rules, parent);
  if (c === p) return true;
  const prefix = p.endsWith(rules.path.sep) ? p : `${p}${rules.path.sep}`;
  return c.startsWith(prefix);
}

/** A filesystem root: `/`, `C:\`, or a UNC share root such as `\\server\share\`. */
export function isFilesystemRoot(rules: PathRules, value: string): boolean {
  const resolved = rules.path.resolve(value);
  return comparable(rules, resolved) === comparable(rules, rules.path.parse(resolved).root);
}

/** Why a location was refused: a message for the UI, without the path. */
export interface LocationProblem {
  readonly code: 'unsafe-location';
  readonly message: string;
}

const refuse = (message: string): LocationProblem => ({ code: 'unsafe-location', message });

/**
 * A path the sidecar refuses before touching the disk. On Windows: a UNC or device path
 * (`\\server\share`, `\\?\...`, the NT prefix `\??\...`), because resolving or reading it makes Windows connect to the
 * server over SMB and offer the user's credentials. On macOS and Linux: a Windows drive or UNC
 * path, which would otherwise resolve as a relative name inside the sidecar's working directory.
 */
export function checkPathShape(rules: PathRules, value: string): LocationProblem | null {
  if (rules.path === win32) {
    return /^[\\/]{2}/.test(value) || value.startsWith('\\??\\')
      ? refuse('Network folders are not supported; pick a folder on this computer.')
      : null;
  }
  if (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\')) {
    return refuse('This is a Windows path; pick a folder on this computer.');
  }
  return null;
}

export interface PickedLocationInput {
  /** The real path of the picked folder (or of where it will be created). */
  readonly target: string;
  /** The real path of the home folder. */
  readonly home: string;
  /** The real path of the projects folder, when one is configured and exists. */
  readonly projectsFolder: string | null;
  /** The root folders of every project this machine knows (the recents index and the scan). */
  readonly projectRoots: readonly string[];
}

/**
 * A picked folder may live anywhere except where creating a project would take over a folder the
 * person relies on: a filesystem root, the home folder, the projects folder or any folder that
 * contains it (which would swallow every other project), a folder inside an existing project
 * (which would nest a repository in its app or data), or anything in the projects folder other
 * than a direct child (the default location's job).
 */
export function checkPickedLocation(
  rules: PathRules,
  input: PickedLocationInput,
): LocationProblem | null {
  const takeOver = 'A project cannot take over a drive, the home folder or the projects folder.';
  if (isFilesystemRoot(rules, input.target)) return refuse(takeOver);
  if (isSamePath(rules, input.target, input.home)) return refuse(takeOver);
  if (input.projectsFolder !== null) {
    if (isSameOrInside(rules, input.projectsFolder, input.target)) return refuse(takeOver);
    if (
      isSameOrInside(rules, input.target, input.projectsFolder) &&
      !isSamePath(rules, rules.path.dirname(input.target), input.projectsFolder)
    ) {
      return refuse('Inside the projects folder, a project goes directly in it.');
    }
  }
  if (input.projectRoots.some((root) => isSameOrInside(rules, input.target, root))) {
    return refuse('A project cannot be created inside another project.');
  }
  return null;
}

/**
 * A projects folder must not sit at or inside an existing project: new projects would land in its
 * folder and nest a repository there.
 */
export function checkProjectsFolder(
  rules: PathRules,
  input: {
    readonly folder: string;
    readonly home: string;
    readonly projectRoots: readonly string[];
  },
): LocationProblem | null {
  if (isFilesystemRoot(rules, input.folder) || isSamePath(rules, input.folder, input.home)) {
    return refuse('The projects folder cannot be a drive or the home folder; pick a folder in it.');
  }
  if (input.projectRoots.some((root) => isSameOrInside(rules, input.folder, root))) {
    return refuse('The projects folder cannot be inside a project.');
  }
  return null;
}

const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
export const FOLDER_NAME_MAX_LENGTH = 60;

/**
 * A folder name for a project name that is safe on every OS: lowercase ASCII letters, digits and
 * dashes, no reserved Windows device names. Falls back to `project` when nothing is left.
 */
export function folderNameFor(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, FOLDER_NAME_MAX_LENGTH)
    .replace(/-+$/, '');
  if (slug.length === 0) return 'project';
  return WINDOWS_RESERVED.test(slug) ? `${slug}-project` : slug;
}
