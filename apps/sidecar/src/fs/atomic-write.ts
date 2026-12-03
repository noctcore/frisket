import { randomBytes } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** Errors Windows raises while another process (an indexer, an antivirus) holds the target. */
const TRANSIENT_RENAME_ERRORS = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_ATTEMPTS = 5;

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** True for the errors Windows raises while another process briefly holds a file. */
export function isTransientFsError(error: unknown): boolean {
  return TRANSIENT_RENAME_ERRORS.has((error as NodeJS.ErrnoException | null)?.code ?? '');
}

/**
 * Run a file operation, retrying with a short backoff while it fails with a transient Windows
 * lock error (an indexer or antivirus holding the file). Any other error is thrown at once.
 */
export async function retryTransient<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= RENAME_ATTEMPTS || !isTransientFsError(error)) throw error;
      await delay(20 * attempt);
    }
  }
}

/**
 * Replace `path` with `contents` so a reader sees the old file or the new one, never a half
 * written one: write a temp file in the same directory, flush it to disk, then rename it over the
 * target. The temp file is removed if anything fails.
 */
export async function writeFileAtomic(path: string, contents: string): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    const handle = await open(temp, 'w');
    try {
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await retryTransient(() => rename(temp, path));
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
