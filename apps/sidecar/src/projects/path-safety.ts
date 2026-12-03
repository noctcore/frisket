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

export type PickedLocationProblem = 'unsafe-location' | null;

export interface PickedLocationInput {
  /** The real path of the picked folder (or of where it will be created). */
  readonly target: string;
  /** The real path of the home folder. */
  readonly home: string;
  /** The real path of the projects folder, when one is configured and exists. */
  readonly projectsFolder: string | null;
}

/**
 * A picked folder may live anywhere except where creating a project would take over a folder the
 * person relies on: a filesystem root, the home folder, or the projects folder or any folder that
 * contains it (which would swallow every other project).
 */
export function checkPickedLocation(
  rules: PathRules,
  input: PickedLocationInput,
): PickedLocationProblem {
  if (isFilesystemRoot(rules, input.target)) return 'unsafe-location';
  if (isSamePath(rules, input.target, input.home)) return 'unsafe-location';
  if (input.projectsFolder !== null && isSameOrInside(rules, input.projectsFolder, input.target)) {
    return 'unsafe-location';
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
