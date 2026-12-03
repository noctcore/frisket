import { checkProjectName, PROJECT_ID_PATTERN } from '@frisket/core';

export type AppNames =
  | { readonly ok: true; readonly name: string; readonly packageName: string }
  | { readonly ok: false; readonly message: string };

const COMBINING_MARKS = /\p{M}/gu;

/** Lower case ASCII letters, digits and single hyphens, or an empty string when none are left. */
function slug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The names the app is written with: the project's display name, checked by core's project name
 * rule, and the npm package name for its `package.json`. The package name comes from the display
 * name when it has ASCII letters or digits (`Café Studio` becomes `cafe-studio`), and from the
 * project id otherwise (`Москва` with id `moskva-1` becomes `moskva-1`). Both shapes are always a
 * valid package.json `name`.
 */
export function appNames(rawName: string, projectId: string): AppNames {
  const checked = checkProjectName(rawName);
  if ('problem' in checked) {
    return { ok: false, message: `The project name is invalid: ${checked.problem}.` };
  }
  if (!PROJECT_ID_PATTERN.test(projectId)) {
    return { ok: false, message: `The project id ${JSON.stringify(projectId)} is invalid.` };
  }
  const fromName = slug(checked.name);
  return {
    ok: true,
    name: checked.name,
    packageName: fromName.length > 0 ? fromName : projectId.toLowerCase(),
  };
}
