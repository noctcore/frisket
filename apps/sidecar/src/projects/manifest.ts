import { open } from 'node:fs/promises';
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
 * a lock); the result carries the errno. `too-large`: bigger than `MANIFEST_MAX_BYTES`.
 */
export type ReadManifestErrorCode =
  'missing' | 'unreadable' | 'too-large' | 'not-json' | ManifestErrorCode | ProjectErrorCode;

export type ReadManifestResult =
  | { readonly ok: true; readonly manifest: ProjectManifest }
  | {
      readonly ok: false;
      readonly code: ReadManifestErrorCode;
      readonly message: string;
      /** The file system error code, such as `EACCES`, when the read itself failed. */
      readonly errno?: string;
    };

/**
 * The largest `project.json` read. A real manifest is about 1 KB; the cap keeps a huge or hostile
 * file in a scanned folder from exhausting memory.
 */
export const MANIFEST_MAX_BYTES = 1024 * 1024;

/** What a bounded read found: the text, or that the file is over the cap. */
export type BoundedRead = { readonly text: string } | { readonly tooLarge: true };

export interface ReadManifestDeps {
  /** Reads at most `maxBytes` of a file as UTF-8. Injected so tests can raise any errno. */
  readonly readFile?: (path: string, maxBytes: number) => Promise<BoundedRead>;
}

/**
 * Read up to `maxBytes + 1` bytes and report a file over the cap without reading the rest, so
 * the limit holds even if the file grows between a size check and the read.
 */
export async function readBounded(path: string, maxBytes: number): Promise<BoundedRead> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let filled = 0;
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    if (filled > maxBytes) return { tooLarge: true };
    return { text: buffer.subarray(0, filled).toString('utf8') };
  } finally {
    await handle.close();
  }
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
  const read = deps.readFile ?? readBounded;
  const path = manifestPath(projectRoot);
  let text: string;
  try {
    const result = await read(path, MANIFEST_MAX_BYTES);
    if ('tooLarge' in result) {
      return {
        ok: false,
        code: 'too-large',
        message: `${path} is larger than ${String(MANIFEST_MAX_BYTES)} bytes`,
      };
    }
    text = result.text;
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
