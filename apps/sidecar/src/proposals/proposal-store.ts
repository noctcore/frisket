import {
  PROPOSAL_PATCH_MAX_LENGTH,
  type Proposal,
  type ProposalFile,
  ProposalIdSchema,
  type ProposalView,
} from '@frisket/contracts';
import { PROJECT_LAYOUT } from '@frisket/core';
import { randomUUID } from 'node:crypto';
import { appendFile, lstat, mkdir, open, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

import { writeFileAtomic } from '../fs/atomic-write.ts';
import { ProjectOperationError } from '../projects/errors.ts';
import { GitError, type GitPlumbing } from '../projects/git.ts';
import { identityOf } from '../projects/identity.ts';
import { localExcludePath, preTurnRules, readLocalExclude } from './ignore-rules.ts';
import {
  ancestorsOf,
  assertRepositoryRoot,
  diffTrees,
  entriesAt,
  hashOnDisk,
  type IgnoreRules,
  indexInfoOf,
  nulFields,
  pathsOf,
  PLUMBING_TIMEOUT_MS,
  restoreSide,
  snapshotTree,
  type SnapshotDeps,
  type TreeChange,
} from './tree-snapshot.ts';

/** The project a proposal belongs to: its id and its folder. */
export interface ProposalProject {
  readonly id: string;
  readonly root: string;
}

const META_FILE = 'proposal.json';
const PATCH_FILE = 'changes.patch';
const INDEX_FILE = 'index';
const RULES_DIR = 'rules';
const META_VERSION = 2;
const SUBJECT_MAX_LENGTH = 64;
const BODY_PROMPT_MAX_LENGTH = 2_000;
/** The most of a diff kept on disk; the rest is cut and the proposal says so. */
const PATCH_FILE_MAX_BYTES = 8 * 1024 * 1024;
/** How many changed paths a conflict message names. */
const CONFLICT_PATHS_SHOWN = 20;
/** Signing a commit can wait on a passphrase prompt; give it time, but not forever. */
const COMMIT_TIMEOUT_MS = 120_000;
/** The identity Apply commits with when the person has none set in git. */
const FALLBACK_IDENTITY = { name: 'Frisket', email: 'frisket@localhost' } as const;
const EXCLUDE_LINE = `/${PROJECT_LAYOUT.proposals.join('/')}/`;

const TreeIdSchema = z.string().regex(/^[0-9a-f]{40,64}$/);

/**
 * What `.frisket/proposals/<id>/proposal.json` holds. `running` is the in-flight marker: it is
 * written before the turn starts, so a crash mid turn leaves it behind with the pre-turn tree.
 * `failed` is a turn whose after-turn capture failed: it can still be discarded. `view` is
 * `switching` while Compare or Discard is rewriting files, so a failure half way is retried.
 */
const MetaSchema = z.object({
  version: z.literal(META_VERSION),
  id: ProposalIdSchema,
  projectId: z.string(),
  state: z.enum(['running', 'pending', 'failed']),
  prompt: z.string(),
  createdAt: z.iso.datetime(),
  view: z.enum(['proposed', 'pre-turn', 'switching']),
  baseTree: TreeIdSchema,
  baseHead: TreeIdSchema.nullable(),
  /** Untracked folders that existed before the turn, so a restore never removes them. */
  keptFolders: z.array(z.string()),
  /** The local exclude file as it was before the turn. */
  excludeText: z.string(),
  proposedTree: TreeIdSchema.nullable(),
  files: z.array(z.object({ path: z.string(), change: z.enum(['added', 'modified', 'deleted']) })),
  patchTruncated: z.boolean(),
  changesIgnoreRules: z.boolean(),
  /** Set just before Apply moves HEAD, so an Apply cut short finishes instead of committing twice. */
  applyingCommit: TreeIdSchema.nullable(),
  failure: z.string().nullable(),
});
type Meta = z.infer<typeof MetaSchema>;

export interface ProposalStoreDeps {
  readonly git: GitPlumbing;
  readonly now: () => Date;
  readonly newId?: () => string;
  readonly platform?: NodeJS.Platform;
  readonly log?: (message: string) => void;
}

export interface ProposalStore {
  /**
   * Snapshot the tree before a turn and leave the in-flight marker. Refused with
   * `proposal-pending` while a proposal waits or another turn runs in the project.
   */
  beginTurn(project: ProposalProject, prompt: string): Promise<string>;
  /**
   * Capture the tree after the turn. A turn that changed nothing leaves no proposal; a capture
   * that fails leaves a `failed` proposal that can still be discarded.
   */
  finishTurn(project: ProposalProject, proposalId: string): Promise<Proposal | null>;
  /** Drop a marker whose turn never started. */
  abandonTurn(project: ProposalProject, proposalId: string): Promise<void>;
  /**
   * Turn every marker a crashed turn left behind into a pending (or failed) proposal, so the
   * person can still discard back to the pre-turn tree. `live` names turns still running here.
   */
  recover(project: ProposalProject, live: ReadonlySet<string>): Promise<void>;
  list(project: ProposalProject): Promise<Proposal[]>;
  apply(project: ProposalProject, proposalId: string): Promise<{ commit: string }>;
  discard(project: ProposalProject, proposalId: string): Promise<void>;
  compare(project: ProposalProject, proposalId: string, show: ProposalView): Promise<Proposal>;
}

/** The first line of the prompt, squeezed to one short commit subject. */
export function commitMessageOf(prompt: string, files: readonly ProposalFile[]): string {
  const line = prompt.trim().split(/\r?\n/)[0]?.replace(/\s+/g, ' ') ?? '';
  const summary =
    line.length === 0
      ? 'agent changes'
      : line.length > SUBJECT_MAX_LENGTH
        ? `${line.slice(0, SUBJECT_MAX_LENGTH - 3).trimEnd()}...`
        : line;
  const quoted = prompt.trim().slice(0, BODY_PROMPT_MAX_LENGTH);
  const listed = files.map(({ path, change }) => `  ${change}: ${path}`).join('\n');
  return `Apply proposal: ${summary}\n\nPrompt:\n${quoted}\n\nFiles:\n${listed}\n`;
}

const changeOf = (change: TreeChange): ProposalFile['change'] =>
  change.before === null ? 'added' : change.after === null ? 'deleted' : 'modified';

const conflict = (message: string, paths: readonly string[]): ProjectOperationError => {
  const shown = paths.slice(0, CONFLICT_PATHS_SHOWN).join(', ');
  const more =
    paths.length > CONFLICT_PATHS_SHOWN
      ? ` and ${String(paths.length - CONFLICT_PATHS_SHOWN)} more`
      : '';
  return new ProjectOperationError(
    'proposal-conflict',
    paths.length === 0 ? `${message}.` : `${message}: ${shown}${more}`,
  );
};

const unsafeData = (): ProjectOperationError =>
  new ProjectOperationError(
    'unsafe-location',
    'The project data folder (.frisket/proposals) is a link or not a folder.',
  );

export function createProposalStore(deps: ProposalStoreDeps): ProposalStore {
  const { git } = deps;
  const snapshot: SnapshotDeps = { git, platform: deps.platform ?? process.platform };
  const newId = deps.newId ?? randomUUID;
  const locks = new Map<string, Promise<unknown>>();

  /** Run proposal work for one project folder one call at a time. */
  const locked = <T>(root: string, work: () => Promise<T>): Promise<T> => {
    const previous = locks.get(root) ?? Promise.resolve();
    const next = previous.then(work, work);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    locks.set(root, settled);
    void settled.then(() => {
      if (locks.get(root) === settled) locks.delete(root);
    });
    return next;
  };

  /**
   * The proposals folder, checked before every read, write and remove: `.frisket` and
   * `.frisket/proposals` must be real folders (never links) inside the project folder. Null when
   * it does not exist and `create` is false.
   */
  async function proposalsDir(root: string, create: boolean): Promise<string | null> {
    let current = root;
    for (const segment of PROJECT_LAYOUT.proposals) {
      current = join(current, segment);
      let info;
      try {
        info = await lstat(current);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (!create) return null;
        try {
          await mkdir(current);
        } catch (made) {
          if ((made as NodeJS.ErrnoException).code !== 'EEXIST') throw made;
        }
        info = await lstat(current);
      }
      if (info.isSymbolicLink() || !info.isDirectory()) throw unsafeData();
    }
    const real = await realpath(current);
    const [inside, top] = await Promise.all([identityOf(dirname(dirname(real))), identityOf(root)]);
    if (inside === null || inside !== top) throw unsafeData();
    return current;
  }

  /** One proposal's folder, checked; null when it is missing. */
  async function dirOf(root: string, id: string): Promise<string | null> {
    const parent = await proposalsDir(root, false);
    if (parent === null) return null;
    const dir = join(parent, id);
    try {
      const info = await lstat(dir);
      if (info.isSymbolicLink() || !info.isDirectory()) throw unsafeData();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    return dir;
  }

  async function requireDir(root: string, id: string): Promise<string> {
    const dir = await dirOf(root, id);
    if (dir === null) {
      throw new ProjectOperationError('unknown-proposal', 'No proposal with this id is waiting.');
    }
    return dir;
  }

  const refOf = (id: string, side: 'base' | 'proposed'): string =>
    `refs/frisket/proposals/${id}/${side}`;

  async function writeMeta(root: string, meta: Meta): Promise<void> {
    const dir = await requireDir(root, meta.id);
    await writeFileAtomic(join(dir, META_FILE), `${JSON.stringify(meta, null, 2)}\n`);
  }

  /** Every proposal folder's meta; a folder without a readable meta is `null`. Links are skipped. */
  async function readAll(root: string): Promise<{ id: string; meta: Meta | null }[]> {
    const parent = await proposalsDir(root, false);
    if (parent === null) return [];
    const all: { id: string; meta: Meta | null }[] = [];
    const entries = await readdir(parent, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || !ProposalIdSchema.safeParse(entry.name).success) continue;
      let meta: Meta | null;
      try {
        const parsed = MetaSchema.safeParse(
          JSON.parse(await readFile(join(parent, entry.name, META_FILE), 'utf8')),
        );
        meta = parsed.success && parsed.data.id === entry.name ? parsed.data : null;
      } catch {
        meta = null;
      }
      all.push({ id: entry.name, meta });
    }
    return all;
  }

  async function remove(root: string, id: string): Promise<void> {
    for (const side of ['base', 'proposed'] as const) {
      await git.run(root, ['update-ref', '-d', refOf(id, side)]).catch(() => undefined);
    }
    const dir = await dirOf(root, id);
    if (dir !== null) await rm(dir, { recursive: true, force: true });
  }

  async function metaOf(project: ProposalProject, id: string): Promise<Meta> {
    const found = (await readAll(project.root)).find((entry) => entry.id === id)?.meta;
    if (found === undefined || found === null || found.state === 'running') {
      throw new ProjectOperationError('unknown-proposal', 'No proposal with this id is waiting.');
    }
    return found;
  }

  /** At most `PROPOSAL_PATCH_MAX_LENGTH` of the stored patch; never the whole file in memory. */
  async function patchOf(dir: string): Promise<{ text: string; cut: boolean }> {
    let handle;
    try {
      handle = await open(join(dir, PATCH_FILE), 'r');
    } catch {
      return { text: '', cut: false };
    }
    try {
      // UTF-8 needs at most four bytes per UTF-16 unit pair; read enough, then cut by length.
      const buffer = Buffer.alloc(PROPOSAL_PATCH_MAX_LENGTH * 3 + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const text = buffer.subarray(0, bytesRead).toString('utf8');
      const cut = text.length > PROPOSAL_PATCH_MAX_LENGTH || bytesRead === buffer.length;
      return { text: text.slice(0, PROPOSAL_PATCH_MAX_LENGTH), cut };
    } finally {
      await handle.close();
    }
  }

  async function toWire(root: string, meta: Meta): Promise<Proposal> {
    const { text, cut } = await patchOf(await requireDir(root, meta.id));
    return {
      id: meta.id,
      projectId: meta.projectId,
      status: meta.state === 'failed' ? 'failed' : 'pending',
      prompt: meta.prompt,
      createdAt: meta.createdAt,
      view: meta.view,
      files: meta.files,
      patch: text,
      patchTruncated: meta.patchTruncated || cut,
      changesIgnoreRules: meta.changesIgnoreRules,
    };
  }

  async function rulesOf(root: string, meta: Meta): Promise<IgnoreRules> {
    const dir = await requireDir(root, meta.id);
    return preTurnRules(git, root, join(dir, RULES_DIR), meta.baseTree, meta.excludeText);
  }

  /** Folders a restore must never remove: those of the pre-turn tree and the kept ones. */
  async function keptFoldersOf(root: string, meta: Meta): Promise<Set<string>> {
    const kept = new Set<string>();
    for (const path of await pathsOf(git, root, meta.baseTree)) {
      for (const folder of ancestorsOf(path)) kept.add(folder);
    }
    for (const folder of meta.keptFolders) {
      kept.add(folder);
      for (const above of ancestorsOf(folder)) kept.add(above);
    }
    return kept;
  }

  /** Snapshot the folder now against the pre-turn tree. */
  async function proposedTreeOf(root: string, meta: Meta): Promise<string> {
    const dir = await requireDir(root, meta.id);
    return snapshotTree(snapshot, root, join(dir, INDEX_FILE), {
      basePaths: await pathsOf(git, root, meta.baseTree),
      rules: await rulesOf(root, meta),
    });
  }

  /** Capture the tree now as the proposed side of a running (or failed) marker. */
  async function capture(root: string, meta: Meta): Promise<Proposal | null> {
    try {
      const proposedTree = await proposedTreeOf(root, meta);
      const changes = await diffTrees(git, root, meta.baseTree, proposedTree);
      if (changes.length === 0) {
        await remove(root, meta.id);
        return null;
      }
      const dir = await requireDir(root, meta.id);
      await git.run(root, ['update-ref', refOf(meta.id, 'proposed'), proposedTree]);
      await rm(join(dir, PATCH_FILE), { force: true });
      const { truncated } = await git.toFile(
        root,
        ['diff-tree', '-p', '--binary', '--no-renames', meta.baseTree, proposedTree],
        join(dir, PATCH_FILE),
        { flags: 'wx', maxBytes: PATCH_FILE_MAX_BYTES, timeoutMs: PLUMBING_TIMEOUT_MS },
      );
      const excludeNow = await readLocalExclude(git, root);
      const pending: Meta = {
        ...meta,
        state: 'pending',
        view: 'proposed',
        proposedTree,
        files: changes.map((change) => ({ path: change.path, change: changeOf(change) })),
        patchTruncated: truncated,
        changesIgnoreRules:
          excludeNow !== meta.excludeText ||
          changes.some(({ path }) => path.split('/').at(-1) === '.gitignore'),
        failure: null,
      };
      await writeMeta(root, pending);
      return await toWire(root, pending);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.log?.(`sidecar: capturing proposal ${meta.id} failed: ${message}`);
      // The pre-turn tree is still held, so the person can discard back to it.
      await writeMeta(root, { ...meta, state: 'failed', failure: message }).catch(() => undefined);
      throw error;
    }
  }

  /** The changes of a proposal; a failed one is captured again first. */
  async function changesOf(root: string, meta: Meta): Promise<TreeChange[]> {
    const proposed = meta.proposedTree ?? (await proposedTreeOf(root, meta));
    return diffTrees(git, root, meta.baseTree, proposed);
  }

  /**
   * Refuse to rewrite a path the person changed after the turn: each changed path must still
   * hold the bytes of the side the proposal shows (either side while it is switching).
   */
  async function assertUntouched(root: string, meta: Meta, changes: readonly TreeChange[]) {
    if (meta.proposedTree === null) return;
    const onDisk = await hashOnDisk(
      snapshot,
      root,
      changes.map(({ path }) => path),
    );
    const matches = (path: string, side: 'before' | 'after', change: TreeChange): boolean =>
      (onDisk.get(path) ?? null) === (change[side]?.oid ?? null);
    const changed = changes
      .filter((change) => {
        const before = matches(change.path, 'before', change);
        const after = matches(change.path, 'after', change);
        if (meta.view === 'proposed') return !after;
        if (meta.view === 'pre-turn') return !before;
        return !before && !after;
      })
      .map(({ path }) => path);
    if (changed.length > 0) throw conflict('These files changed after the turn', changed);
  }

  async function show(root: string, meta: Meta, view: ProposalView): Promise<Meta> {
    if (meta.view === view) return meta;
    const changes = await changesOf(root, meta);
    await assertUntouched(root, meta, changes);
    await writeMeta(root, { ...meta, view: 'switching' });
    await restoreSide(snapshot, root, changes, view === 'proposed' ? 'after' : 'before', {
      keptFolders: await keptFoldersOf(root, meta),
      rules: await rulesOf(root, meta),
    });
    const next: Meta = { ...meta, view };
    await writeMeta(root, next);
    return next;
  }

  async function headCommit(root: string): Promise<string | null> {
    const output = await git.run(root, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], {
      allowExitCodes: [1],
    });
    const head = output.toString('utf8').trim();
    return head === '' ? null : head;
  }

  /**
   * Keep the proposal folders out of the person's own `git status` and `git add`, through the
   * repository's local exclude file (never a committed `.gitignore`). A shared git folder outside
   * the project (a linked worktree) is left alone.
   */
  async function excludeProposals(root: string): Promise<void> {
    const file = await localExcludePath(git, root);
    if (file === null) {
      deps.log?.('sidecar: the git folder is outside the project; proposals are not excluded');
      return;
    }
    let current = '';
    try {
      current = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (current.split(/\r?\n/).includes(EXCLUDE_LINE)) return;
    await mkdir(dirname(file), { recursive: true });
    const separator = current === '' || current.endsWith('\n') ? '' : '\n';
    await appendFile(file, `${separator}${EXCLUDE_LINE}\n`);
  }

  /** The person's git identity, or Frisket's for any part they have not set. */
  async function identityEnv(root: string): Promise<Record<string, string>> {
    const read = async (key: string): Promise<string> =>
      (await git.run(root, ['config', '--get', key], { allowExitCodes: [1] }))
        .toString('utf8')
        .trim();
    const env: Record<string, string> = {};
    if ((await read('user.name')) === '') {
      env.GIT_AUTHOR_NAME = FALLBACK_IDENTITY.name;
      env.GIT_COMMITTER_NAME = FALLBACK_IDENTITY.name;
    }
    if ((await read('user.email')) === '') {
      env.GIT_AUTHOR_EMAIL = FALLBACK_IDENTITY.email;
      env.GIT_COMMITTER_EMAIL = FALLBACK_IDENTITY.email;
    }
    return env;
  }

  /** Finish an Apply whose commit is already HEAD: update the index and drop the proposal. */
  async function finishApply(root: string, meta: Meta, changes: readonly TreeChange[]) {
    // The person's index now matches the new commit for the changed paths.
    await git.run(root, ['update-index', '-z', '--index-info'], { input: indexInfoOf(changes) });
    await remove(root, meta.id);
  }

  /**
   * Refuse Apply when HEAD moved under the changed paths since the turn, or when the person has
   * staged changes on them: the commit would silently undo or mix in their work.
   */
  async function assertApplicable(root: string, meta: Meta, head: string | null, paths: string[]) {
    if (head !== meta.baseHead) {
      const [then, now] = await Promise.all([
        entriesAt(git, root, meta.baseHead),
        entriesAt(git, root, head),
      ]);
      const moved = paths.filter((path) => then.get(path) !== now.get(path));
      if (moved.length > 0) throw conflict('These files changed in a commit after the turn', moved);
    }
    const staged = new Set(
      nulFields(
        head === null
          ? await git.run(root, ['ls-files', '-z'])
          : await git.run(root, ['diff-index', '--cached', '-z', '--name-only', head], {
              timeoutMs: PLUMBING_TIMEOUT_MS,
            }),
      ),
    );
    const touched = paths.filter((path) => staged.has(path));
    if (touched.length > 0) throw conflict('These files have staged changes', touched);
  }

  async function commitTree(root: string, meta: Meta, tree: string, head: string | null) {
    try {
      const output = await git.run(
        root,
        ['commit-tree', tree, ...(head === null ? [] : ['-p', head]), '-F', '-'],
        {
          input: commitMessageOf(meta.prompt, meta.files),
          env: await identityEnv(root),
          timeoutMs: COMMIT_TIMEOUT_MS,
        },
      );
      return output.toString('utf8').trim();
    } catch (error) {
      if (error instanceof GitError && (error as GitError & { timedOut?: boolean }).timedOut) {
        throw new GitError(
          'git-failed',
          'git commit-tree did not finish in time; if your commits are signed, the signing prompt may be waiting',
        );
      }
      throw error;
    }
  }

  return {
    beginTurn: (project, prompt) =>
      locked(project.root, async () => {
        await assertRepositoryRoot(git, project.root);
        const parent = await proposalsDir(project.root, true);
        if (parent === null) throw unsafeData();
        for (const { id, meta } of await readAll(project.root)) {
          if (meta === null) {
            // A folder from a turn that crashed before its marker was written: nothing ran yet.
            await remove(project.root, id);
            continue;
          }
          throw new ProjectOperationError(
            'proposal-pending',
            meta.state === 'running'
              ? 'A turn is still running in this project.'
              : 'Apply or discard the waiting proposal before the next turn.',
          );
        }
        await excludeProposals(project.root);
        const id = newId();
        await mkdir(join(parent, id));
        try {
          const dir = await requireDir(project.root, id);
          const baseTree = await snapshotTree(snapshot, project.root, join(dir, INDEX_FILE));
          await git.run(project.root, ['update-ref', refOf(id, 'base'), baseTree]);
          const untrackedFolders = nulFields(
            await git.run(
              project.root,
              [
                'ls-files',
                '-z',
                '--others',
                '--exclude-standard',
                '--directory',
                '--',
                '.',
                ':(exclude).frisket',
              ],
              { timeoutMs: PLUMBING_TIMEOUT_MS },
            ),
          ).filter((entry) => entry.endsWith('/'));
          await writeMeta(project.root, {
            version: META_VERSION,
            id,
            projectId: project.id,
            state: 'running',
            prompt,
            createdAt: deps.now().toISOString(),
            view: 'proposed',
            baseTree,
            baseHead: await headCommit(project.root),
            keptFolders: untrackedFolders.map((folder) => folder.replace(/\/$/, '')),
            excludeText: await readLocalExclude(git, project.root),
            proposedTree: null,
            files: [],
            patchTruncated: false,
            changesIgnoreRules: false,
            applyingCommit: null,
            failure: null,
          });
        } catch (error) {
          await remove(project.root, id);
          throw error;
        }
        return id;
      }),

    finishTurn: (project, proposalId) =>
      locked(project.root, async () => {
        const meta = (await readAll(project.root)).find((entry) => entry.id === proposalId)?.meta;
        if (meta?.state !== 'running') return null;
        return capture(project.root, meta);
      }),

    abandonTurn: (project, proposalId) =>
      locked(project.root, () => remove(project.root, proposalId)),

    recover: (project, live) =>
      locked(project.root, async () => {
        for (const { id, meta } of await readAll(project.root)) {
          if (live.has(id)) continue;
          if (meta === null) {
            await remove(project.root, id);
          } else if (meta.state === 'running') {
            deps.log?.(`sidecar: keeping an interrupted turn as proposal ${id}`);
            // A failed capture is recorded as `failed`; the open goes on.
            await capture(project.root, meta).catch(() => undefined);
          }
        }
      }),

    list: (project) =>
      locked(project.root, async () => {
        const all = await readAll(project.root);
        const shown = all.flatMap(({ meta }) =>
          meta !== null && meta.state !== 'running' ? [meta] : [],
        );
        return Promise.all(shown.map((meta) => toWire(project.root, meta)));
      }),

    apply: (project, proposalId) =>
      locked(project.root, async () => {
        const { root } = project;
        let meta = await metaOf(project, proposalId);
        if (meta.state === 'failed' || meta.proposedTree === null) {
          throw conflict('This turn could not be captured; discard it', []);
        }
        const head = await headCommit(root);
        if (meta.applyingCommit !== null && head === meta.applyingCommit) {
          // An earlier Apply moved HEAD and stopped before it finished.
          await finishApply(root, meta, await changesOf(root, meta));
          return { commit: head };
        }
        meta = await show(root, meta, 'proposed');
        const changes = await changesOf(root, meta);
        const paths = changes.map(({ path }) => path);
        await assertApplicable(root, meta, head, paths);
        // The commit holds exactly the turn's paths, as they were on disk after the turn, on top
        // of HEAD; other uncommitted work in the folder stays uncommitted.
        const indexFile = join(await requireDir(root, meta.id), INDEX_FILE);
        const env = { GIT_INDEX_FILE: indexFile };
        await rm(indexFile, { force: true });
        if (head !== null) await git.run(root, ['read-tree', head], { env });
        await git.run(root, ['update-index', '-z', '--index-info'], {
          input: indexInfoOf(changes),
          env,
        });
        const tree = (await git.run(root, ['write-tree'], { env })).toString('utf8').trim();
        await rm(indexFile, { force: true });
        const commit = await commitTree(root, meta, tree, head);
        await writeMeta(root, { ...meta, applyingCommit: commit });
        await git.run(root, [
          'update-ref',
          '-m',
          'frisket: apply proposal',
          'HEAD',
          commit,
          head ?? '',
        ]);
        await finishApply(root, meta, changes);
        return { commit };
      }),

    discard: (project, proposalId) =>
      locked(project.root, async () => {
        const meta = await metaOf(project, proposalId);
        const changes = await changesOf(project.root, meta);
        await assertUntouched(project.root, meta, changes);
        await writeMeta(project.root, { ...meta, view: 'switching' });
        await restoreSide(snapshot, project.root, changes, 'before', {
          keptFolders: await keptFoldersOf(project.root, meta),
          rules: await rulesOf(project.root, meta),
        });
        await remove(project.root, meta.id);
      }),

    compare: (project, proposalId, view) =>
      locked(project.root, async () => {
        const meta = await metaOf(project, proposalId);
        if (meta.state === 'failed' || meta.proposedTree === null) {
          throw conflict('This turn could not be captured; discard it', []);
        }
        return toWire(project.root, await show(project.root, meta, view));
      }),
  };
}
