/** The longest project name accepted, in characters. */
export const MAX_PROJECT_NAME_LENGTH = 80;

export type ProjectNameCheck =
  | { readonly ok: true; readonly name: string; readonly packageName: string }
  | { readonly ok: false; readonly message: string };

// Control characters, plus the line and paragraph separators that end a line in some parsers.
const FORBIDDEN = /[\p{Cc}\u2028\u2029]/u;
const COMBINING_MARKS = /\p{M}/gu;

/**
 * Check a project's display name and derive the npm package name for its app. The display name
 * is kept as typed (trimmed); the package name is lower case ASCII letters, digits and single
 * hyphens, which is always a valid package.json `name`. A name with no ASCII letter or digit has
 * no package name and is rejected.
 */
export function checkProjectName(raw: string): ProjectNameCheck {
  const name = raw.trim();
  if (name.length === 0) return { ok: false, message: 'The project name is empty.' };
  if (name.length > MAX_PROJECT_NAME_LENGTH) {
    return {
      ok: false,
      message: `The project name is longer than ${MAX_PROJECT_NAME_LENGTH} characters.`,
    };
  }
  if (FORBIDDEN.test(name)) {
    return { ok: false, message: 'The project name contains a control character or line break.' };
  }
  const packageName = name
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (packageName.length === 0) {
    return {
      ok: false,
      message: 'The project name needs at least one letter from a to z or a digit.',
    };
  }
  return { ok: true, name, packageName };
}
