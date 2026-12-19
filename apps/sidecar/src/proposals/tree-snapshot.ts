import { chmod, lstat, mkdir, readlink, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { GitError, type GitCommand } from '../projects/git.ts';

/** The folder Frisket keeps its own data in; never captured into a proposal. */
export const DATA_FOLDER = '.frisket';

const ZERO_MODE = '000000';
const SYMLINK_MODE = '120000';
const EXECUTABLE_MODE = '100755';
const FILE_MODE = '100644';

/** One entry of a tree: its git mode and object id. */
export interface TreeEntry {
  readonly mode: string;
  readonly oid: string;
}

/** One path that differs between two trees: its entry on each side, or null where it is absent. */
export interface TreeChange {
  readonly path: string;
  readonly before: TreeEntry | null;
  readonly after: TreeEntry | null;
}

/** Split git's NUL separated output into its fields, without the empty tail. */
function nulFields(output: Buffer): string[] {
  const fields = output.toString('utf8').split('\0');
  if (fields.at(-1) === '') fields.pop();
  return fields;
}

/** The path on disk of a git path (always `/` separated) inside the project folder. */
export const diskPath = (root: string, path: string): string => join(root, ...path.split('/'));

/**
 * Refuse a git path that could reach outside the project folder: an absolute path, a `..` or `.`
 * segment, a drive letter, or a parent folder that is a link. Git never records such paths, but
 * the check keeps every write and delete inside the folder whatever the repository holds.
 */
async function assertInside(root: string, path: string): Promise<void> {
  const segments = path.split('/');
  const unsafe = segments.some(
    (segment) =>
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('\\') ||
      segment.includes(':'),
  );
  if (unsafe || segments[0]?.toLowerCase() === '.git') {
    throw new GitError('git-failed', 'a proposal path is not inside the project folder');
  }
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    current = join(current, segment);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw new GitError('git-failed', 'a proposal path goes through a link');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }
}

export interface SnapshotDeps {
  readonly git: GitCommand;
  readonly platform: NodeJS.Platform;
}

/** Fail unless `root` is the top folder of its own git repository. */
export async function assertRepositoryRoot(git: GitCommand, root: string): Promise<void> {
  const prefix = (await git(root, ['rev-parse', '--show-prefix'])).toString('utf8').trim();
  if (prefix !== '') {
    throw new GitError('git-failed', 'the project folder is not the top of its git repository');
  }
}

/**
 * Write the project folder as it is on disk into the object store and return its tree id. Every
 * tracked file and every untracked file git does not ignore is hashed with `--no-filters`, so the
 * tree holds the exact bytes (no line ending or filter conversion) and a restore writes them back
 * byte for byte. `.frisket/` is left out. Builds the tree in `indexFile`, never in the person's
 * own index.
 */
export async function snapshotTree(
  deps: SnapshotDeps,
  root: string,
  indexFile: string,
): Promise<string> {
  const { git } = deps;
  const listed = nulFields(
    await git(root, [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      '.',
      `:(exclude)${DATA_FOLDER}`,
    ]),
  );
  const indexModes = new Map<string, string>();
  if (deps.platform === 'win32') {
    // Windows has no executable bit; keep the mode the index already records.
    for (const line of nulFields(await git(root, ['ls-files', '-z', '--stage']))) {
      const tab = line.indexOf('\t');
      indexModes.set(line.slice(tab + 1), line.slice(0, line.indexOf(' ')));
    }
  }

  const files: { path: string; mode: string }[] = [];
  const entries: string[] = [];
  for (const path of new Set(listed)) {
    let info;
    try {
      info = await lstat(diskPath(root, path));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (info.isSymbolicLink()) {
      const target = await readlink(diskPath(root, path), { encoding: 'buffer' });
      const oid = (await git(root, ['hash-object', '-w', '--stdin'], { input: target }))
        .toString('utf8')
        .trim();
      entries.push(`${SYMLINK_MODE} ${oid}\t${path}`);
    } else if (info.isFile()) {
      const mode =
        deps.platform === 'win32'
          ? indexModes.get(path) === EXECUTABLE_MODE
            ? EXECUTABLE_MODE
            : FILE_MODE
          : (info.mode & 0o111) === 0
            ? FILE_MODE
            : EXECUTABLE_MODE;
      files.push({ path, mode });
    }
    // Anything else (a nested repository, a socket) is not part of a proposal.
  }

  // `--stdin-paths` reads one path per line, so a name with a line break is hashed on its own.
  const plain = files.filter(({ path }) => !/[\r\n]/.test(path));
  const odd = files.filter(({ path }) => /[\r\n]/.test(path));
  if (plain.length > 0) {
    const oids = (
      await git(root, ['hash-object', '-w', '--no-filters', '--stdin-paths'], {
        input: `${plain.map(({ path }) => path).join('\n')}\n`,
      })
    )
      .toString('utf8')
      .trim()
      .split('\n');
    plain.forEach(({ path, mode }, index) => {
      entries.push(`${mode} ${String(oids[index])}\t${path}`);
    });
  }
  for (const { path, mode } of odd) {
    const oid = (await git(root, ['hash-object', '-w', '--no-filters', '--', path]))
      .toString('utf8')
      .trim();
    entries.push(`${mode} ${oid}\t${path}`);
  }

  await rm(indexFile, { force: true });
  const env = { GIT_INDEX_FILE: indexFile };
  if (entries.length > 0) {
    await git(root, ['update-index', '-z', '--add', '--index-info'], {
      input: `${entries.join('\0')}\0`,
      env,
    });
  }
  const tree = (await git(root, ['write-tree'], { env })).toString('utf8').trim();
  await rm(indexFile, { force: true });
  return tree;
}

const entryOf = (mode: string, oid: string): TreeEntry | null =>
  mode === ZERO_MODE ? null : { mode, oid };

/** Every path that differs between two trees, renames shown as a delete and an add. */
export async function diffTrees(
  git: GitCommand,
  root: string,
  from: string,
  to: string,
): Promise<TreeChange[]> {
  const fields = nulFields(await git(root, ['diff-tree', '-r', '-z', '--no-renames', from, to]));
  const changes: TreeChange[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [oldMode = '', newMode = '', oldOid = '', newOid = ''] = String(fields[index])
      .slice(1)
      .split(' ');
    changes.push({
      path: String(fields[index + 1]),
      before: entryOf(oldMode, oldOid),
      after: entryOf(newMode, newOid),
    });
  }
  return changes;
}

/** The unified diff between two trees, binary files included, as git writes it. */
export const patchBetween = (
  git: GitCommand,
  root: string,
  from: string,
  to: string,
): Promise<Buffer> => git(root, ['diff-tree', '-p', '--binary', '--no-renames', from, to]);

/** Read many blobs in one `cat-file --batch` call. */
async function readBlobs(
  git: GitCommand,
  root: string,
  oids: readonly string[],
): Promise<Map<string, Buffer>> {
  const blobs = new Map<string, Buffer>();
  if (oids.length === 0) return blobs;
  const output = await git(root, ['cat-file', '--batch'], { input: `${oids.join('\n')}\n` });
  let offset = 0;
  for (const oid of oids) {
    const headerEnd = output.indexOf(0x0a, offset);
    const [, type, size] = output.subarray(offset, headerEnd).toString('utf8').split(' ');
    if (type !== 'blob' || size === undefined) {
      throw new GitError('git-failed', 'a proposal blob is missing from the repository');
    }
    const start = headerEnd + 1;
    const end = start + Number(size);
    blobs.set(oid, output.subarray(start, end));
    offset = end + 1;
  }
  return blobs;
}

/** Remove a file or link, then any folders it leaves empty, up to the project folder. */
async function removePath(root: string, path: string): Promise<void> {
  const target = diskPath(root, path);
  try {
    const info = await lstat(target);
    if (info.isDirectory()) return;
    await rm(target, { force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const segments = path.split('/').slice(0, -1);
  while (segments.length > 0) {
    try {
      await rmdir(diskPath(root, segments.join('/')));
    } catch {
      return;
    }
    segments.pop();
  }
}

/**
 * Make every changed path on disk match one side of the changes: `before` or `after`. Paths the
 * side does not have are removed; the others are written from the object store with their exact
 * bytes and mode. Nothing outside the project folder is ever written or removed, and an existing
 * link is replaced, never written through.
 */
export async function restoreSide(
  deps: SnapshotDeps,
  root: string,
  changes: readonly TreeChange[],
  side: 'before' | 'after',
): Promise<void> {
  for (const change of changes) await assertInside(root, change.path);
  const writes = changes.flatMap((change) => {
    const entry = change[side];
    return entry === null ? [] : [{ path: change.path, entry }];
  });
  // Removals first, so a file that becomes a folder (or the other way round) has room.
  for (const change of changes) {
    if (change[side] === null) await removePath(root, change.path);
  }
  const blobs = await readBlobs(
    deps.git,
    root,
    writes.map(({ entry }) => entry.oid),
  );
  for (const { path, entry } of writes) {
    const target = diskPath(root, path);
    const bytes = blobs.get(entry.oid) ?? Buffer.alloc(0);
    await mkdir(diskPath(root, path.split('/').slice(0, -1).join('/') || '.'), {
      recursive: true,
    });
    try {
      const info = await lstat(target);
      if (info.isDirectory()) {
        throw new GitError('git-failed', 'a folder stands where a proposal file goes');
      }
      await rm(target, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (entry.mode === SYMLINK_MODE) {
      await symlink(bytes.toString('utf8'), target);
      continue;
    }
    await writeFile(target, bytes);
    if (deps.platform !== 'win32') {
      await chmod(target, entry.mode === EXECUTABLE_MODE ? 0o755 : 0o644);
    }
  }
}

/** The index lines that set each changed path to its `after` side (mode 0 removes it). */
export const indexInfoOf = (changes: readonly TreeChange[]): string =>
  changes
    .map(({ path, before, after }) =>
      after === null
        ? `0 ${'0'.repeat(before?.oid.length ?? 40)}\t${path}`
        : `${after.mode} ${after.oid}\t${path}`,
    )
    .join('\0') + '\0';
