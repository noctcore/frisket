import { readFile as fsReadFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type ManifestErrorCode, parseProjectManifest } from '@frisket/contracts';
import {
  PROJECT_LAYOUT,
  type ProjectErrorCode,
  type ProjectManifest,
  validateManifest,
} from '@frisket/core';

/**
 * Why a project folder's manifest could not be used. `missing`: no file or no folder.
 * `unreadable`: the file exists but cannot be read (a folder named project.json, no permission,
 * a lock); the result carries the errno.
 */
export type ReadManifestErrorCode =
  'missing' | 'unreadable' | 'not-json' | ManifestErrorCode | ProjectErrorCode;

export type ReadManifestResult =
  | { readonly ok: true; readonly manifest: ProjectManifest }
  | {
      readonly ok: false;
      readonly code: ReadManifestErrorCode;
      readonly message: string;
      /** The file system error code, such as `EACCES`, when the read itself failed. */
      readonly errno?: string;
    };

export interface ReadManifestDeps {
  /** Reads a file as UTF-8. Injected so tests can raise any errno. */
  readonly readFile?: (path: string) => Promise<string>;
}

const BYTE_ORDER_MARK = '\uFEFF';

/**
 * A manifest already parsed from JSON: the contract checks the version and the shape, then the
 * core rules check what a schema cannot (a blank name, an update before the creation).
 */
export function checkManifest(raw: unknown): ReadManifestResult {
  const parsed = parseProjectManifest(raw);
  if (!parsed.ok) return { ok: false, code: parsed.error.code, message: parsed.error.message };
  const valid = validateManifest(parsed.manifest);
  if (!valid.ok) return { ok: false, code: valid.error.code, message: valid.error.message };
  return { ok: true, manifest: valid.manifest };
}

/** The path of `project.json` inside a project folder. */
export const manifestPath = (projectRoot: string): string =>
  join(projectRoot, ...PROJECT_LAYOUT.manifest);

/**
 * Read and check `project.json` in `projectRoot`. Never throws: the recent list is rebuilt by
 * scanning folders, and one bad folder must show as unavailable rather than fail the scan.
 */
export async function readProjectManifest(
  projectRoot: string,
  deps: ReadManifestDeps = {},
): Promise<ReadManifestResult> {
  const read = deps.readFile ?? ((path: string) => fsReadFile(path, 'utf8'));
  const path = manifestPath(projectRoot);
  let text: string;
  try {
    text = await read(path);
  } catch (error) {
    const errno = (error as NodeJS.ErrnoException | null)?.code;
    if (errno === 'ENOENT' || errno === 'ENOTDIR') {
      return { ok: false, code: 'missing', message: `no project.json in ${projectRoot}`, errno };
    }
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      code: 'unreadable',
      message: `cannot read ${path}: ${reason}`,
      ...(typeof errno === 'string' ? { errno } : {}),
    };
  }
  // Windows PowerShell 5 writes UTF-8 with a byte order mark, which JSON.parse refuses.
  if (text.startsWith(BYTE_ORDER_MARK)) text = text.slice(BYTE_ORDER_MARK.length);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, code: 'not-json', message: `${path} is not valid JSON` };
  }
  return checkManifest(raw);
}
