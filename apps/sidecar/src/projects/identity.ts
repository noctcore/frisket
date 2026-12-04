import { stat } from 'node:fs/promises';

/**
 * A folder's identity: its device and inode (on Windows the volume serial and file index), as
 * `stat` reports them with `bigint: true` so large Windows file indexes stay exact. Two spellings
 * of one folder (a link, a different case or Unicode normalization on macOS, an 8.3 short name or
 * a `subst` drive on Windows) have one identity, which a string comparison cannot promise.
 */
export type Identity = string;

/** The identity of `path`, or null when it does not exist or the file system reports no inode. */
export async function identityOf(path: string): Promise<Identity | null> {
  try {
    const info = await stat(path, { bigint: true });
    // Some file systems report inode 0 for everything; such an identity proves nothing.
    return info.ino === 0n ? null : `${String(info.dev)}:${String(info.ino)}`;
  } catch (error) {
    const errno = (error as NodeJS.ErrnoException | null)?.code;
    if (errno === 'ENOENT' || errno === 'ENOTDIR') return null;
    throw error;
  }
}

/**
 * The identities of an existing folder and of every folder above it, nearest first, ending at the
 * filesystem root. Entries are null where the file system reports no inode.
 */
export async function identityChain(
  existing: string,
  dirname: (path: string) => string,
): Promise<(Identity | null)[]> {
  const chain: (Identity | null)[] = [];
  let current = existing;
  for (;;) {
    chain.push(await identityOf(current));
    const parent = dirname(current);
    if (parent === current) return chain;
    current = parent;
  }
}
