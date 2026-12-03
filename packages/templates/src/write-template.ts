import { lstat, mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PROJECT_LAYOUT } from '@frisket/core';

import { CreatedTree, FolderChangedError } from './created-tree.ts';
import { type NameEncoding, PROJECT_NAME_PLACEHOLDER, type TemplateManifest } from './manifest.ts';
import { appNames } from './project-name.ts';

export type WriteTemplateErrorCode =
  | 'invalid-name'
  | 'not-absolute'
  | 'project-missing'
  | 'app-not-a-folder'
  | 'app-not-empty'
  | 'unsafe-path'
  | 'template-invalid'
  | 'source-missing'
  | 'folder-changed'
  | 'write-failed';

export type WriteTemplateResult =
  | { readonly ok: true; readonly appRoot: string; readonly files: readonly string[] }
  | {
      readonly ok: false;
      readonly code: WriteTemplateErrorCode;
      readonly message: string;
      /**
       * Template files this call wrote and left in `app/` because removing them was not safe (a
       * folder on their path changed, or the file is no longer the one written). Empty when the
       * call wrote nothing or took everything back.
       */
      readonly leftFiles?: readonly string[];
    };

export interface WriteTemplateOptions {
  readonly template: TemplateManifest;
  /** The absolute path of an existing project folder. The app is written to its `app/`. */
  readonly projectRoot: string;
  readonly projectName: string;
  /** The project's id; it names the app's package when the project name has no ASCII letters. */
  readonly projectId: string;
  /** The folder the template files are read from. Defaults to the repo's `templates/<id>`. */
  readonly sourceRoot?: string;
}

/** The repo folder a template's files live in. */
export function templateSourceRoot(template: TemplateManifest): string {
  return fileURLToPath(new URL(`../../../templates/${template.id}/`, import.meta.url));
}

function fail(code: WriteTemplateErrorCode, message: string): WriteTemplateResult {
  return { ok: false, code, message };
}

/**
 * The path segments of a manifest file, or `null` when the path could reach outside the folder
 * it is joined to: absolute, empty, a backslash, a drive letter, or a `.` or `..` segment.
 */
function safeSegments(file: string): readonly string[] | null {
  if (file.length === 0 || file.includes('\\') || file.includes(':') || file.startsWith('/')) {
    return null;
  }
  const segments = file.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    return null;
  }
  return segments;
}

/** True when `target` is `root` itself or inside it. */
function isInside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function singleQuoted(text: string): string {
  return `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
}

/** The file's text with the placeholder replaced, or `null` when the placeholder is missing. */
function fillName(text: string, encoding: NameEncoding, name: string): string | null {
  const [needle, value] =
    encoding === 'html'
      ? [PROJECT_NAME_PLACEHOLDER, escapeHtml(name)]
      : [`'${PROJECT_NAME_PLACEHOLDER}'`, singleQuoted(name)];
  if (!text.includes(needle)) return null;
  // A function replacement, so `$` in a name is never read as a replacement pattern.
  return text.replaceAll(needle, () => value);
}

function withPackageName(text: string, packageName: string): string | null {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) return null;
  return `${JSON.stringify({ ...manifest, name: packageName }, null, 2)}\n`;
}

/**
 * Make sure `appRoot` is a missing or empty real folder: `created` when this call made it,
 * `existing` when it was already there and empty, or the failure.
 */
async function prepareAppFolder(
  appRoot: string,
): Promise<WriteTemplateResult | 'created' | 'existing'> {
  try {
    const stats = await lstat(appRoot);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      return fail('app-not-a-folder', `${appRoot} exists and is not a folder.`);
    }
    if ((await readdir(appRoot)).length > 0) {
      return fail(
        'app-not-empty',
        `${appRoot} is not empty; the template is never written over files.`,
      );
    }
    return 'existing';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return fail('write-failed', `Cannot read ${appRoot}: ${String(error)}`);
    }
  }
  try {
    await mkdir(appRoot);
    return 'created';
  } catch (error) {
    return fail('write-failed', `Cannot create ${appRoot}: ${String(error)}`);
  }
}

/**
 * Write a template into `<projectRoot>/app/` with the project name filled in. Never throws. It
 * refuses a relative project path, an `app` that is not an empty real folder, and any manifest
 * path that could land outside `app/`. Every file is created new (never overwritten), so a file
 * that appears while writing fails the write instead of being replaced. Every folder and file it
 * creates is pinned by identity: a folder that changes on the way (renamed away and replaced by a
 * link) stops the write, and a failed write removes only entries that are still its own when it
 * checks. The checks narrow the race to the moment between a check and the next file system call;
 * they do not make the write atomic against a process that keeps changing the folder.
 */
export async function writeTemplate(options: WriteTemplateOptions): Promise<WriteTemplateResult> {
  const { template, projectRoot } = options;
  const name = appNames(options.projectName, options.projectId);
  if (!name.ok) return fail('invalid-name', name.message);
  if (!isAbsolute(projectRoot)) {
    return fail('not-absolute', `The project path ${projectRoot} is not absolute.`);
  }
  const sourceRoot = options.sourceRoot ?? templateSourceRoot(template);
  const appRoot = join(projectRoot, ...PROJECT_LAYOUT.app);

  const plan: { readonly file: string; readonly source: string; readonly target: string }[] = [];
  for (const file of template.files) {
    const segments = safeSegments(file);
    const target = segments === null ? appRoot : join(appRoot, ...segments);
    if (segments === null || target === appRoot || !isInside(appRoot, target)) {
      return fail('unsafe-path', `The template file ${file} would be written outside ${appRoot}.`);
    }
    plan.push({ file, source: join(sourceRoot, ...segments), target });
  }
  const fills = new Map(template.fill.map((fill) => [fill.file, fill.encoding]));
  const unknownFill = [...fills.keys()].find((file) => !template.files.includes(file));
  if (unknownFill !== undefined) {
    return fail('template-invalid', `${unknownFill} is filled but is not a template file.`);
  }

  const writes: { readonly file: string; readonly target: string; readonly content: Buffer }[] = [];
  for (const entry of plan) {
    let content: Buffer;
    try {
      content = await readFile(entry.source);
    } catch (error) {
      return fail(
        'source-missing',
        `Cannot read the template file ${entry.source}: ${String(error)}`,
      );
    }
    const encoding = fills.get(entry.file);
    if (entry.file === 'package.json' || encoding !== undefined) {
      const text = content.toString('utf8');
      const filled =
        encoding === undefined
          ? withPackageName(text, name.packageName)
          : fillName(text, encoding, name.name);
      if (filled === null) {
        return fail(
          'template-invalid',
          `The template file ${entry.file} cannot take the project name.`,
        );
      }
      content = Buffer.from(filled, 'utf8');
    }
    writes.push({ file: entry.file, target: entry.target, content });
  }

  if (!(await isFolder(projectRoot))) {
    return fail('project-missing', `The project folder ${projectRoot} does not exist.`);
  }
  const prepared = await prepareAppFolder(appRoot);
  if (typeof prepared !== 'string') return prepared;

  let tree: CreatedTree;
  try {
    tree = await CreatedTree.start(appRoot, prepared === 'created');
  } catch {
    return fail('folder-changed', `${appRoot} changed before the template was written.`);
  }
  for (const entry of writes) {
    // A folder replaced by a link would send this write outside app/, so stop instead.
    const changed = await tree.changedFolder();
    if (changed !== null) return folderChanged(changed, tree.writtenFiles);
    try {
      await tree.makeFolders(dirname(entry.target));
      await tree.writeNewFile(entry.target, entry.file, entry.content);
    } catch (error) {
      if (error instanceof FolderChangedError)
        return folderChanged(error.folder, tree.writtenFiles);
      const leftFiles = await tree.removeAll();
      return {
        ok: false,
        code: 'write-failed',
        message: `Cannot write ${entry.target}: ${String(error)}`,
        ...(leftFiles.length === 0 ? {} : { leftFiles }),
      };
    }
  }
  // A folder swapped during the last write is caught here instead of reporting success.
  const changedAtEnd = await tree.changedFolder();
  if (changedAtEnd !== null) return folderChanged(changedAtEnd, tree.writtenFiles);
  return { ok: true, appRoot, files: tree.writtenFiles };
}

/** A folder on the write path changed: stop, and leave what was written, since removing is unsafe. */
function folderChanged(folder: string, written: readonly string[]): WriteTemplateResult {
  return {
    ok: false,
    code: 'folder-changed',
    message: `${folder} changed while the template was being written; the files already written were left in place.`,
    ...(written.length === 0 ? {} : { leftFiles: written }),
  };
}

/** True when `path` is a folder. Follows links: a project folder may sit behind one (macOS /tmp). */
async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
