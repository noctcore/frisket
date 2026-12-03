import { lstat, mkdir, open, rmdir, unlink } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** What a file system entry is, independent of its path: its device and inode (file index). */
interface Identity {
  readonly dev: bigint;
  readonly ino: bigint;
}

const sameIdentity = (a: Identity, b: Identity): boolean => a.dev === b.dev && a.ino === b.ino;

/** The identity of the real folder at `path`, or `null` when it is missing, a link or not a folder. */
async function folderIdentity(path: string): Promise<Identity | null> {
  try {
    const stats = await lstat(path, { bigint: true });
    return stats.isDirectory() && !stats.isSymbolicLink() ? stats : null;
  } catch {
    return null;
  }
}

/** The identity of the regular file at `path`, or `null` when it is missing or not a file. */
async function fileIdentity(path: string): Promise<Identity | null> {
  try {
    const stats = await lstat(path, { bigint: true });
    return stats.isFile() ? stats : null;
  } catch {
    return null;
  }
}

// Windows reports these while an indexer or antivirus briefly holds a just written file.
// ENOTEMPTY is transient only there (a delete pending in a folder); elsewhere it is final.
const TRANSIENT = new Set(
  process.platform === 'win32' ? ['EBUSY', 'EPERM', 'ENOTEMPTY'] : ['EBUSY', 'EPERM'],
);

/** Run `step`, retrying a few times on a transient Windows lock error; give up quietly. */
async function withRetry(step: () => Promise<unknown>): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await step();
      return;
    } catch (error) {
      if (!TRANSIENT.has((error as NodeJS.ErrnoException).code ?? '')) return;
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

/** Thrown when a folder on the write path is not the one this writer made or checked. */
export class FolderChangedError extends Error {
  readonly folder: string;

  constructor(folder: string) {
    super(`${folder} changed while the template was being written`);
    this.folder = folder;
    this.name = 'FolderChangedError';
  }
}

/**
 * The folders and files one template write creates under `root`, each pinned by its identity so
 * the writer can tell when a path no longer leads where it did: a folder renamed away and
 * replaced by a link, for example. Writes stop when a pinned folder changes, and cleanup removes
 * only entries that are still the very ones this writer created when it checks. A change between
 * a check and the next `open`, `unlink` or `rmdir` is not caught: the checks narrow the race, they
 * do not close it.
 */
export class CreatedTree {
  private readonly pinned = new Map<string, Identity>();
  private readonly madeFolders: string[] = [];
  private readonly files: {
    readonly path: string;
    readonly name: string;
    readonly id: Identity;
  }[] = [];

  private readonly root: string;

  private constructor(root: string) {
    this.root = root;
  }

  /** Pin `root`, which must be a real folder; `created` says whether this write made it. */
  static async start(root: string, created: boolean): Promise<CreatedTree> {
    const tree = new CreatedTree(root);
    const id = await folderIdentity(root);
    if (id === null) throw new FolderChangedError(root);
    tree.pinned.set(root, id);
    if (created) tree.madeFolders.push(root);
    return tree;
  }

  /** The template names of the files written so far, in order. */
  get writtenFiles(): readonly string[] {
    return this.files.map((file) => file.name);
  }

  /** The first pinned folder that is no longer the same real folder, or `null` when none is. */
  async changedFolder(): Promise<string | null> {
    for (const [path, id] of this.pinned) {
      const now = await folderIdentity(path);
      if (now === null || !sameIdentity(now, id)) return path;
    }
    return null;
  }

  /**
   * Create `folder` and the missing folders between it and the root, one level at a time, and pin
   * each. A level that already exists must be one this writer pinned.
   */
  async makeFolders(folder: string): Promise<void> {
    let current = this.root;
    for (const segment of relative(this.root, folder)
      .split(sep)
      .filter((part) => part.length > 0)) {
      current = join(current, segment);
      try {
        await mkdir(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (!this.pinned.has(current)) throw new FolderChangedError(current);
        continue;
      }
      const id = await folderIdentity(current);
      if (id === null) throw new FolderChangedError(current);
      this.pinned.set(current, id);
      this.madeFolders.push(current);
    }
  }

  /** Create the new file `path` (never over an existing one) and pin it under `name`. */
  async writeNewFile(path: string, name: string, content: Uint8Array): Promise<void> {
    const handle = await open(path, 'wx');
    try {
      const id = await handle.stat({ bigint: true });
      this.files.push({ path, name, id });
      await handle.writeFile(content);
    } finally {
      await handle.close();
    }
  }

  /**
   * Take back what this write created. When any pinned folder changed, nothing is removed: a
   * path may now lead somewhere else. Otherwise each file is unlinked only while it is still the
   * file this writer created, and each folder is removed with `rmdir`, which never removes a
   * folder that holds something. Returns the template names of the files left in place. A swap
   * between a file's identity check and its `unlink` is still followed (see the class comment).
   */
  async removeAll(): Promise<readonly string[]> {
    if ((await this.changedFolder()) !== null) return this.writtenFiles;
    const left: string[] = [];
    for (const file of this.files) {
      const now = await fileIdentity(file.path);
      if (now === null || !sameIdentity(now, file.id)) {
        if (now !== null) left.push(file.name);
        continue;
      }
      await withRetry(() => unlink(file.path));
    }
    for (const folder of [...this.madeFolders].reverse()) {
      const id = this.pinned.get(folder);
      const now = await folderIdentity(folder);
      if (id !== undefined && now !== null && sameIdentity(now, id)) {
        await withRetry(() => rmdir(folder));
      }
    }
    return left;
  }
}
