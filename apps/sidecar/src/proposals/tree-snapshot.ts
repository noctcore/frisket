import {
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  rm,
  rmdir,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';

import { GitError, type GitPlumbing } from '../projects/git.ts';

/** The folder Frisket keeps its own data in; never captured into a proposal. */
export const DATA_FOLDER = '.frisket';

/**
 * Hashing a whole project folder or writing its patch can take far longer than one quick git
 * call (a big asset folder, a virus scanner on Windows), so these steps get a longer, still
 * bounded, timeout.
 */
export const PLUMBING_TIMEOUT_MS = 180_000;
/** Blobs read into memory together on a restore; a bigger blob streams straight to its file. */
const BLOB_BATCH_BYTES = 16 * 1024 * 1024;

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

export interface SnapshotDeps {
  readonly git: GitPlumbing;
  readonly platform: NodeJS.Platform;
}

/** Split git's NUL separated output into its fields, without the empty tail. */
export function nulFields(output: Buffer): string[] {
  const fields = output.toString('utf8').split('\0');
  if (fields.at(-1) === '') fields.pop();
  return fields;
}

/** The path on disk of a git path (always `/` separated) inside the project folder. */
export const diskPath = (root: string, path: string): string => join(root, ...path.split('/'));

/** Every folder above a git path, nearest the root first: `a/b/c` gives `a`, `a/b`. */
export function ancestorsOf(path: string): string[] {
  const segments = path.split('/');
  return segments.slice(0, -1).map((_, index) => segments.slice(0, index + 1).join('/'));
}

const isMissing = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

/**
 * Refuse a git path with a `..`, `.` or empty segment, a drive or backslash on Windows, or one
 * inside `.git`.
 */
function assertPlainPath(path: string): void {
  const segments = path.split('/');
  const unsafe = segments.some(
    (segment) =>
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      // On Windows a backslash or colon in a name would be a separator or a drive.
      (process.platform === 'win32' && (segment.includes('\\') || segment.includes(':'))),
  );
  if (unsafe || segments[0]?.toLowerCase() === '.git') {
    throw new GitError('git-failed', 'a proposal path is not inside the project folder');
  }
}

/**
 * Check, right before a write or delete, that every folder above `path` is a real folder (not a
 * link, not a file). Returns false when one is missing. Never cached: a folder can become a link
 * between two operations.
 */
async function parentsAreReal(root: string, path: string): Promise<boolean> {
  assertPlainPath(path);
  for (const folder of ancestorsOf(path)) {
    let info;
    try {
      info = await lstat(diskPath(root, folder));
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new GitError('git-failed', `a folder above ${path} is a link or a file`);
    }
  }
  return true;
}

/** Create the folders above `path` one level at a time, refusing to go through a link. */
async function ensureParents(root: string, path: string): Promise<void> {
  assertPlainPath(path);
  for (const folder of ancestorsOf(path)) {
    const target = diskPath(root, folder);
    try {
      await mkdir(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const info = await lstat(target);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new GitError('git-failed', `a folder above ${path} is a link or a file`);
    }
  }
}

/**
 * Remembers, per folder, whether it is a real folder. A path under a link or a file is not read
 * through: the link (or file) itself is the change, as git does it.
 */
function createFolderWalker(root: string) {
  const kinds = new Map<string, 'folder' | 'other' | 'missing'>();
  const kindOf = async (folder: string): Promise<'folder' | 'other' | 'missing'> => {
    const known = kinds.get(folder);
    if (known !== undefined) return known;
    let kind: 'folder' | 'other' | 'missing';
    try {
      const info = await lstat(diskPath(root, folder));
      kind = !info.isSymbolicLink() && info.isDirectory() ? 'folder' : 'other';
    } catch (error) {
      if (!isMissing(error)) throw error;
      kind = 'missing';
    }
    kinds.set(folder, kind);
    return kind;
  };
  return {
    /** The nearest-root folder above `path` that is a link or a file, `missing`, or null. */
    async blocker(path: string): Promise<string | null> {
      for (const folder of ancestorsOf(path)) {
        const kind = await kindOf(folder);
        if (kind === 'other') return folder;
        if (kind === 'missing') return 'missing';
      }
      return null;
    },
  };
}

/** True for a name `hash-object --stdin-paths` would misread (it C-unquotes a leading `"`). */
const needsOwnHash = (path: string): boolean => path.startsWith('"') || /[\r\n]/.test(path);

/** Files git could not read (no permission, locked): named, so the person can fix them. */
export class UnreadableFilesError extends GitError {
  readonly paths: readonly string[];

  constructor(paths: readonly string[]) {
    const more = paths.length > 1 ? ` and ${String(paths.length - 1)} more` : '';
    super(
      'git-failed',
      `Frisket cannot read ${String(paths[0])}${more}; check the file's permissions.`,
    );
    this.paths = paths;
    this.name = 'UnreadableFilesError';
  }
}

/** The files among `paths` that cannot be opened for reading. */
async function unreadableOf(root: string, paths: readonly string[]): Promise<string[]> {
  const unreadable: string[] = [];
  for (const path of paths) {
    try {
      const handle = await open(diskPath(root, path), 'r');
      await handle.close();
    } catch (error) {
      if (!isMissing(error)) unreadable.push(path);
    }
  }
  return unreadable;
}

/**
 * Hash files as they are on disk with `--no-filters` (exact bytes, no line ending conversion).
 * `write` stores them in the object database; without it only the ids come back. A file git
 * cannot read fails the call with an {@link UnreadableFilesError} that names it.
 */
async function hashFiles(
  deps: SnapshotDeps,
  root: string,
  paths: readonly string[],
  write: boolean,
): Promise<Map<string, string>> {
  try {
    return await hashAll(deps, root, paths, write);
  } catch (error) {
    const unreadable = await unreadableOf(root, paths);
    if (unreadable.length > 0) throw new UnreadableFilesError(unreadable);
    throw error;
  }
}

async function hashAll(
  deps: SnapshotDeps,
  root: string,
  paths: readonly string[],
  write: boolean,
): Promise<Map<string, string>> {
  const flags = write ? ['-w', '--no-filters'] : ['--no-filters'];
  const oids = new Map<string, string>();
  const plain = paths.filter((path) => !needsOwnHash(path));
  if (plain.length > 0) {
    const lines = (
      await deps.git.run(root, ['hash-object', ...flags, '--stdin-paths'], {
        input: `${plain.join('\n')}\n`,
        timeoutMs: PLUMBING_TIMEOUT_MS,
      })
    )
      .toString('utf8')
      .trim()
      .split('\n');
    plain.forEach((path, index) => oids.set(path, String(lines[index])));
  }
  for (const path of paths.filter(needsOwnHash)) {
    const oid = await deps.git.run(root, ['hash-object', ...flags, '--', path]);
    oids.set(path, oid.toString('utf8').trim());
  }
  return oids;
}

async function hashLink(deps: SnapshotDeps, root: string, path: string, write: boolean) {
  const target = await readlink(diskPath(root, path), { encoding: 'buffer' });
  const oid = await deps.git.run(root, ['hash-object', ...(write ? ['-w'] : []), '--stdin'], {
    input: target,
  });
  return oid.toString('utf8').trim();
}

/** Ignore rules as they were before a turn, to judge paths against after the turn. */
export interface IgnoreRules {
  /** The paths among `paths` the pre-turn rules ignore. */
  ignored(paths: readonly string[]): Promise<Set<string>>;
}

/**
 * The files under `folder` the pre-turn rules do not ignore, walked level by level: a folder the
 * rules ignore (`web/node_modules/`) is dropped before it is read, and a nested repository or a
 * link is never entered.
 */
async function walkNotIgnored(root: string, folder: string, rules: IgnoreRules): Promise<string[]> {
  const files: string[] = [];
  let level = [folder];
  while (level.length > 0) {
    const folders: string[] = [];
    for (const current of level) {
      let entries;
      try {
        entries = await readdir(diskPath(root, current), { withFileTypes: true });
      } catch (error) {
        if (isMissing(error)) continue;
        throw error;
      }
      if (entries.some((entry) => entry.name === '.git')) continue;
      for (const entry of entries) {
        const path = `${current}/${entry.name}`;
        // A link to a folder (a junction on Windows) is an entry of its own, never entered; the
        // lstat makes sure even where the folder entry does not say it is a link.
        if (entry.isDirectory() && !(await lstat(diskPath(root, path))).isSymbolicLink()) {
          folders.push(`${path}/`);
        } else {
          files.push(path);
        }
      }
    }
    const ignored = await rules.ignored(folders);
    level = folders.filter((entry) => !ignored.has(entry)).map((entry) => entry.slice(0, -1));
  }
  return files;
}

/** Fail unless `root` is the top folder of its own git repository. */
export async function assertRepositoryRoot(git: GitPlumbing, root: string): Promise<void> {
  const prefix = (await git.run(root, ['rev-parse', '--show-prefix'])).toString('utf8').trim();
  if (prefix !== '') {
    throw new GitError('git-failed', 'the project folder is not the top of its git repository');
  }
}

export interface SnapshotScope {
  /** For the after-turn snapshot: the paths of the pre-turn tree, kept even if now ignored. */
  readonly basePaths?: ReadonlySet<string>;
  /** For the after-turn snapshot: a new path the pre-turn rules ignore never enters. */
  readonly rules?: IgnoreRules;
  /**
   * Collect files that cannot be read here instead of failing: they are left out of the tree.
   * Only Discard of a failed proposal uses it, and treats each one as changed.
   */
  readonly unreadable?: Set<string>;
}

/**
 * Write the project folder as it is on disk into the object store and return its tree id. Every
 * tracked file and every untracked file git does not ignore is hashed with `--no-filters`, so the
 * tree holds the exact bytes and a restore writes them back byte for byte. `.frisket/` is left
 * out, and nothing under a folder that is a link is read: the link itself is the entry. After a
 * turn the path set stays stable: the pre-turn paths stay in, and a new path is judged by the
 * pre-turn ignore rules, so a turn that edits `.gitignore` can neither pull in an ignored file
 * nor hide a tracked one. Builds the tree in `indexFile`, never in the person's own index.
 */
export async function snapshotTree(
  deps: SnapshotDeps,
  root: string,
  indexFile: string,
  scope: SnapshotScope = {},
): Promise<string> {
  const { git } = deps;
  const exclude = `:(exclude)${DATA_FOLDER}`;
  const listed = nulFields(
    await git.run(
      root,
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.', exclude],
      { timeoutMs: PLUMBING_TIMEOUT_MS },
    ),
  );
  const candidates = new Set(listed);

  if (scope.rules !== undefined) {
    // Paths the current rules ignore but the pre-turn rules did not (the turn added an ignore).
    const ignoredNow = nulFields(
      await git.run(
        root,
        [
          'ls-files',
          '-z',
          '--others',
          '--ignored',
          '--exclude-standard',
          '--directory',
          '--',
          '.',
          exclude,
        ],
        { timeoutMs: PLUMBING_TIMEOUT_MS },
      ),
    );
    // A folder entry keeps its trailing slash, so a `name/` pattern judges it as a folder: a
    // folder ignored before the turn (node_modules/) is never listed file by file.
    const preIgnored = await scope.rules.ignored(ignoredNow);
    for (const entry of ignoredNow) {
      if (preIgnored.has(entry)) continue;
      const path = entry.replace(/\/$/, '');
      if (!entry.endsWith('/')) {
        candidates.add(path);
        continue;
      }
      for (const file of await walkNotIgnored(root, path, scope.rules)) candidates.add(file);
    }
  }
  for (const path of scope.basePaths ?? []) candidates.add(path);

  if (scope.rules !== undefined) {
    const fresh = [...candidates].filter((path) => scope.basePaths?.has(path) !== true);
    for (const path of await scope.rules.ignored(fresh)) candidates.delete(path);
  }

  const indexModes = new Map<string, string>();
  if (deps.platform === 'win32') {
    // Windows has no executable bit, and with core.symlinks off a link is a plain file: keep the
    // mode the index already records.
    for (const line of nulFields(await git.run(root, ['ls-files', '-z', '--stage']))) {
      indexModes.set(line.slice(line.indexOf('\t') + 1), line.slice(0, line.indexOf(' ')));
    }
  }

  const walker = createFolderWalker(root);
  const entries = new Map<string, string>();
  const files: { path: string; mode: string }[] = [];
  const seen = new Set<string>();
  const visit = async (path: string): Promise<void> => {
    if (seen.has(path)) return;
    seen.add(path);
    const blocker = await walker.blocker(path);
    if (blocker === 'missing') return;
    if (blocker !== null) {
      await visit(blocker);
      return;
    }
    let info;
    try {
      info = await lstat(diskPath(root, path));
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
    if (info.isSymbolicLink()) {
      entries.set(path, `${SYMLINK_MODE} ${await hashLink(deps, root, path, true)}\t${path}`);
    } else if (info.isFile()) {
      const indexed = indexModes.get(path);
      const mode =
        deps.platform === 'win32'
          ? indexed === EXECUTABLE_MODE || indexed === SYMLINK_MODE
            ? indexed
            : FILE_MODE
          : (info.mode & 0o111) === 0
            ? FILE_MODE
            : EXECUTABLE_MODE;
      files.push({ path, mode });
    }
    // Anything else (a nested repository, a socket) is not part of a proposal.
  };
  for (const path of [...candidates].sort()) await visit(path);

  let readable = files;
  let oids: Map<string, string>;
  try {
    oids = await hashFiles(
      deps,
      root,
      files.map(({ path }) => path),
      true,
    );
  } catch (error) {
    if (!(error instanceof UnreadableFilesError) || scope.unreadable === undefined) throw error;
    for (const path of error.paths) scope.unreadable.add(path);
    readable = files.filter(({ path }) => !scope.unreadable?.has(path));
    oids = await hashFiles(
      deps,
      root,
      readable.map(({ path }) => path),
      true,
    );
  }
  for (const { path, mode } of readable)
    entries.set(path, `${mode} ${String(oids.get(path))}\t${path}`);

  await rm(indexFile, { force: true });
  const env = { GIT_INDEX_FILE: indexFile };
  if (entries.size > 0) {
    await git.run(root, ['update-index', '-z', '--add', '--index-info'], {
      input: `${[...entries.values()].join('\0')}\0`,
      env,
      timeoutMs: PLUMBING_TIMEOUT_MS,
    });
  }
  const tree = (await git.run(root, ['write-tree'], { env })).toString('utf8').trim();
  await rm(indexFile, { force: true });
  return tree;
}

/** The object id each path has on disk now (null when it is absent or under a link). */
export async function hashOnDisk(
  deps: SnapshotDeps,
  root: string,
  paths: readonly string[],
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  const files: string[] = [];
  const walker = createFolderWalker(root);
  for (const path of paths) {
    result.set(path, null);
    if ((await walker.blocker(path)) !== null) continue;
    let info;
    try {
      info = await lstat(diskPath(root, path));
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
    if (info.isSymbolicLink()) result.set(path, await hashLink(deps, root, path, false));
    else if (info.isFile()) files.push(path);
    else result.set(path, 'not-a-file');
  }
  let hashed: Map<string, string>;
  try {
    hashed = await hashFiles(deps, root, files, false);
  } catch (error) {
    if (!(error instanceof UnreadableFilesError)) throw error;
    // A file that cannot be read matches no side, so it shows as changed after the turn.
    for (const path of error.paths) result.set(path, 'unreadable');
    hashed = await hashFiles(
      deps,
      root,
      files.filter((path) => !error.paths.includes(path)),
      false,
    );
  }
  for (const [path, oid] of hashed) result.set(path, oid);
  return result;
}

const entryOf = (mode: string, oid: string): TreeEntry | null =>
  mode === ZERO_MODE ? null : { mode, oid };

/** Every path that differs between two trees, renames shown as a delete and an add. */
export async function diffTrees(
  git: GitPlumbing,
  root: string,
  from: string,
  to: string,
): Promise<TreeChange[]> {
  const fields = nulFields(
    await git.run(root, ['diff-tree', '-r', '-z', '--no-renames', from, to], {
      timeoutMs: PLUMBING_TIMEOUT_MS,
    }),
  );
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

/** Every path in a tree. */
export async function pathsOf(git: GitPlumbing, root: string, tree: string): Promise<Set<string>> {
  return new Set(
    nulFields(
      await git.run(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', tree], {
        timeoutMs: PLUMBING_TIMEOUT_MS,
      }),
    ),
  );
}

/** The `mode oid` of every path in a commit, or an empty map for none. */
export async function entriesAt(
  git: GitPlumbing,
  root: string,
  commit: string | null,
): Promise<Map<string, string>> {
  const entries = new Map<string, string>();
  if (commit === null) return entries;
  const lines = nulFields(
    await git.run(root, ['ls-tree', '-r', '-z', '--full-tree', commit], {
      timeoutMs: PLUMBING_TIMEOUT_MS,
    }),
  );
  for (const line of lines) {
    const tab = line.indexOf('\t');
    const [mode = '', , oid = ''] = line.slice(0, tab).split(' ');
    entries.set(line.slice(tab + 1), `${mode} ${oid}`);
  }
  return entries;
}

/** Sizes of blobs, from one `cat-file --batch-check` call. */
async function blobSizes(git: GitPlumbing, root: string, oids: readonly string[]) {
  const sizes = new Map<string, number>();
  if (oids.length === 0) return sizes;
  const lines = (
    await git.run(root, ['cat-file', '--batch-check'], { input: `${oids.join('\n')}\n` })
  )
    .toString('utf8')
    .trim()
    .split('\n');
  for (const line of lines) {
    const [oid = '', type, size] = line.split(' ');
    if (type !== 'blob' || size === undefined) {
      throw new GitError('git-failed', 'a proposal blob is missing from the repository');
    }
    sizes.set(oid, Number(size));
  }
  return sizes;
}

/** Read small blobs in one `cat-file --batch` call (the caller keeps the total bounded). */
async function readBlobs(git: GitPlumbing, root: string, oids: readonly string[]) {
  const blobs = new Map<string, Buffer>();
  if (oids.length === 0) return blobs;
  const output = await git.run(root, ['cat-file', '--batch'], { input: `${oids.join('\n')}\n` });
  let offset = 0;
  for (const oid of oids) {
    const headerEnd = output.indexOf(0x0a, offset);
    const size = Number(output.subarray(offset, headerEnd).toString('utf8').split(' ')[2]);
    const start = headerEnd + 1;
    blobs.set(oid, output.subarray(start, start + size));
    offset = start + size + 1;
  }
  return blobs;
}

export interface RestoreOptions {
  /** Folders that existed before the turn: never removed, even when they end up empty. */
  readonly keptFolders: ReadonlySet<string>;
  /** The pre-turn ignore rules: a path they ignore is never removed. */
  readonly rules: IgnoreRules;
}

/** Remove a file or link, then the folders the turn created that it leaves empty. */
async function removePath(root: string, path: string, kept: ReadonlySet<string>) {
  if (!(await parentsAreReal(root, path))) return;
  const target = diskPath(root, path);
  try {
    const info = await lstat(target);
    if (info.isDirectory()) return;
    // `rm` on a link removes the link, never what it points at.
    await rm(target, { force: true });
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  for (const folder of ancestorsOf(path).reverse()) {
    if (kept.has(folder)) return;
    try {
      await rmdir(diskPath(root, folder));
    } catch {
      return;
    }
  }
}

/** Write one blob to a new file at `path`; `wx` refuses to open anything already there. */
async function writeBlob(
  deps: SnapshotDeps,
  root: string,
  path: string,
  entry: TreeEntry,
  bytes: Buffer | null,
  size: number,
): Promise<void> {
  const target = diskPath(root, path);
  const mode = entry.mode === EXECUTABLE_MODE ? 0o755 : 0o644;
  if (entry.mode === SYMLINK_MODE) {
    const link = bytes ?? Buffer.alloc(0);
    try {
      await symlink(link.toString('utf8'), target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EACCES') throw error;
      // No permission to make links (Windows without Developer Mode): write the link's target
      // as a plain file, as git does with core.symlinks off.
      await writeFile(target, link, { flag: 'wx' });
      return;
    }
  }
  if (bytes !== null) {
    const handle = await open(target, 'wx', mode);
    try {
      await handle.writeFile(bytes);
      if (deps.platform !== 'win32') await handle.chmod(mode);
    } finally {
      await handle.close();
    }
    return;
  }
  // A big blob streams from git straight into the new file, through the handle that made it.
  const handle = await open(target, 'wx', mode);
  try {
    const { truncated } = await deps.git.toFile(root, ['cat-file', 'blob', entry.oid], target, {
      flags: 'wx',
      fd: handle.fd,
      maxBytes: size,
      timeoutMs: PLUMBING_TIMEOUT_MS,
    });
    if (truncated) throw new GitError('git-failed', 'a proposal blob was larger than recorded');
    if (deps.platform !== 'win32') await handle.chmod(mode);
  } finally {
    await handle.close();
  }
}

/**
 * Make every changed path on disk match one side of the changes: `before` or `after`. Paths the
 * side does not have are removed (never one the pre-turn ignore rules ignore); the others are
 * written from the object store with their exact bytes and mode. Every folder above a path is
 * checked right before each write or delete, so nothing outside the project folder is touched,
 * and a new file is opened with `wx`, so a link put in its place is never written through.
 */
export async function restoreSide(
  deps: SnapshotDeps,
  root: string,
  changes: readonly TreeChange[],
  side: 'before' | 'after',
  options: RestoreOptions,
): Promise<void> {
  for (const change of changes) assertPlainPath(change.path);
  const removals = changes.filter((change) => change[side] === null);
  // A path that was not in the pre-turn tree and that the pre-turn rules ignore is the person's
  // ignored file, not the turn's: it is never removed.
  const ignored = await options.rules.ignored(
    removals.filter((change) => change.before === null).map(({ path }) => path),
  );
  for (const change of removals) {
    if (!ignored.has(change.path)) await removePath(root, change.path, options.keptFolders);
  }

  const writes = changes.flatMap((change) => {
    const entry = change[side];
    return entry === null ? [] : [{ path: change.path, entry }];
  });
  const sizes = await blobSizes(
    deps.git,
    root,
    writes.map(({ entry }) => entry.oid),
  );
  let batch: { path: string; entry: TreeEntry }[] = [];
  let batchBytes = 0;
  const flush = async (): Promise<void> => {
    const blobs = await readBlobs(
      deps.git,
      root,
      batch.map(({ entry }) => entry.oid),
    );
    for (const { path, entry } of batch) {
      await placeFile(path, entry, blobs.get(entry.oid) ?? Buffer.alloc(0));
    }
    batch = [];
    batchBytes = 0;
  };
  const placeFile = async (path: string, entry: TreeEntry, bytes: Buffer | null) => {
    await ensureParents(root, path);
    const target = diskPath(root, path);
    try {
      const info = await lstat(target);
      if (info.isDirectory()) {
        throw new GitError('git-failed', `a folder stands where ${path} goes`);
      }
      await rm(target, { force: true });
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    await ensureParents(root, path);
    await writeBlob(deps, root, path, entry, bytes, sizes.get(entry.oid) ?? 0);
  };
  for (const write of writes) {
    const size = sizes.get(write.entry.oid) ?? 0;
    if (size > BLOB_BATCH_BYTES) {
      await placeFile(write.path, write.entry, null);
      continue;
    }
    if (batchBytes + size > BLOB_BATCH_BYTES) await flush();
    batch.push(write);
    batchBytes += size;
  }
  if (batch.length > 0) await flush();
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
