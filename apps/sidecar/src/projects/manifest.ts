import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type ManifestErrorCode, parseProjectManifest } from '@frisket/contracts';
import {
  PROJECT_LAYOUT,
  type ProjectErrorCode,
  type ProjectManifest,
  validateManifest,
} from '@frisket/core';

/** Why a project folder's manifest could not be used. */
export type ReadManifestErrorCode = 'missing' | 'not-json' | ManifestErrorCode | ProjectErrorCode;

export type ReadManifestResult =
  | { readonly ok: true; readonly manifest: ProjectManifest }
  | { readonly ok: false; readonly code: ReadManifestErrorCode; readonly message: string };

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

/** Read and check `project.json` in `projectRoot`. Never throws for a bad or missing file. */
export async function readProjectManifest(projectRoot: string): Promise<ReadManifestResult> {
  const path = manifestPath(projectRoot);
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { ok: false, code: 'missing', message: `no project.json in ${projectRoot}` };
    }
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, code: 'not-json', message: `${path} is not valid JSON` };
  }
  return checkManifest(raw);
}
