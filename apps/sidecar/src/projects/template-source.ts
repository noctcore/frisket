/**
 * Where the sidecar reads template files from. A packaged app ships `templates/<id>/` as Tauri
 * resources and the shell passes that folder in `FRISKET_TEMPLATES_DIR`; without the variable (dev
 * mode, tests) the templates package reads the repository's `templates/` folder.
 */
import { stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import type { TemplateRef, TemplateWriter, WriteTemplateOutcome } from './templates.ts';

/** The environment variable the desktop shell sets to the bundled templates folder. */
export const TEMPLATES_DIR_ENV = 'FRISKET_TEMPLATES_DIR';

export type TemplateSource =
  /** No variable: the templates package's own default, the repository folder. */
  | { readonly kind: 'repository' }
  /** The folder that holds one subfolder per template id. */
  | { readonly kind: 'folder'; readonly dir: string }
  /** The variable is set but cannot be used; every create fails with this reason. */
  | { readonly kind: 'invalid'; readonly reason: string };

/** Reads `FRISKET_TEMPLATES_DIR`. An empty value counts as unset; a relative one is refused. */
export function templateSourceFrom(
  env: Readonly<Record<string, string | undefined>>,
): TemplateSource {
  const dir = env[TEMPLATES_DIR_ENV];
  if (dir === undefined || dir === '') return { kind: 'repository' };
  if (!isAbsolute(dir)) {
    return { kind: 'invalid', reason: `${TEMPLATES_DIR_ENV} is not an absolute path: ${dir}` };
  }
  return { kind: 'folder', dir };
}

/** The write step of `@frisket/templates`, with its optional `sourceRoot`. */
export interface TemplatePackage<T extends TemplateRef> {
  find(templateId: string): T | null;
  write(request: {
    readonly template: T;
    readonly projectRoot: string;
    readonly projectName: string;
    readonly projectId: string;
    readonly sourceRoot?: string;
  }): Promise<WriteTemplateOutcome>;
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The host's template writer for `source`. With a folder, each template is read from
 * `<dir>/<id>/` and `ready` reports a missing one before create claims a project folder.
 */
export function createTemplateWriter<T extends TemplateRef>(
  pkg: TemplatePackage<T>,
  source: TemplateSource,
): TemplateWriter<T> {
  if (source.kind === 'repository') {
    return { find: (id) => pkg.find(id), write: (request) => pkg.write(request) };
  }
  if (source.kind === 'invalid') {
    return {
      find: (id) => pkg.find(id),
      ready: () => Promise.resolve(source.reason),
      write: () => Promise.resolve({ ok: false, code: 'source-missing', message: source.reason }),
    };
  }
  const folderOf = (template: T): string => join(source.dir, template.id);
  return {
    find: (id) => pkg.find(id),
    async ready(template) {
      const folder = folderOf(template);
      return (await isFolder(folder))
        ? null
        : `the template folder ${folder} from ${TEMPLATES_DIR_ENV} does not exist`;
    },
    write: (request) => pkg.write({ ...request, sourceRoot: folderOf(request.template) }),
  };
}

/** A startup line for the log: where templates come from, and whether that folder is there. */
export async function describeTemplateSource(source: TemplateSource): Promise<string> {
  switch (source.kind) {
    case 'repository':
      return `templates: ${TEMPLATES_DIR_ENV} is not set, reading the repository templates`;
    case 'invalid':
      return `templates: unusable, ${source.reason}; creating a project will fail`;
    case 'folder':
      return (await isFolder(source.dir))
        ? `templates: reading from ${source.dir}`
        : `templates: ${source.dir} from ${TEMPLATES_DIR_ENV} does not exist; creating a project will fail`;
  }
}
