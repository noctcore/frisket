import {
  PROPOSAL_PATCH_MAX_LENGTH,
  type Proposal,
  type ProposalFile,
  ProposalIdSchema,
  type ProposalView,
} from '@frisket/contracts';
import { PROJECT_LAYOUT } from '@frisket/core';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

import { now as wallClock } from '../clock.ts';
import { writeFileAtomic } from '../fs/atomic-write.ts';
import { ProjectOperationError } from '../projects/errors.ts';
import { GitError, type GitPlumbing } from '../projects/git.ts';
import { identityOf } from '../projects/identity.ts';
import { bounded, withDeadline } from './deadline.ts';
import { localExcludePath, preTurnRules, readLocalExclude } from './ignore-rules.ts';
import {
  ancestorsOf,
  assertRepositoryRoot,
  diffTrees,
  diskPath,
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
const META_VERSION = 3;
/**
 * File times can be coarse (1 s on HFS+, 2 s on FAT32) and round an edit down: a file counts as
 * edited after a time when its mtime or ctime is later than that time minus this slack.
 */
const EDIT_TIME_SLACK_MS = 2_000;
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
/** The object id an unreadable file gets in a failed proposal's changes: it matches nothing. */
const UNREADABLE = 'unreadable';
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
  /** When the after-turn capture started: the end of the turn. Later edits are newer. */
  capturedAt: z.iso.datetime().nullable(),
  /** The agent's last activity while the turn ran (wall clock), kept for recovery. */
  lastActivityAt: z.iso.datetime().nullable(),
  /** Captured on a later open, after Frisket stopped during the turn or its capture. */
  recovered: z.boolean(),
  /**
   * While set, the files on disk are still those a recovery captured, which may hold edits made
   * after the turn: a file modified after this time counts as changed after the turn.
   */
  editedAfter: z.iso.datetime().nullable(),
  /** Set just before Apply moves HEAD, so an Apply cut short finishes instead of committing twice. */
  applyingCommit: TreeIdSchema.nullable(),
  /** The HEAD that commit was made on (null for the first commit of a repository). */
  applyingParent: TreeIdSchema.nullable(),
  failure: z.string().nullable(),
});
type Meta = z.infer<typeof MetaSchema>;

export interface ProposalStoreDeps {
  readonly git: GitPlumbing;
  readonly now: () => Date;
  readonly newId?: () => string;
  readonly platform?: NodeJS.Platform;
  readonly log?: (message: string) => void;
  /** `git --version` output; injected so a test can stand in for an older git. */
  readonly gitVersion?: () => Promise<string>;
  /** The wall clock compared with file times; injected so a test can move it. */
  readonly wallClock?: () => Date;
}

/** The first git that reads `GIT_ATTR_SOURCE`, which keeps an index write from reading attributes. */
const ATTR_SOURCE_GIT: readonly [number, number] = [2, 40];

/** True when `version` (`git version 2.39.5 (Apple Git-154)`) is older than `minimum`. */
export function isOlderGit(version: string, minimum: readonly [number, number]): boolean {
  const match = /(\d+)\.(\d+)/.exec(version);
  // A version Frisket cannot read is treated as old: the safe side.
  if (match === null) return true;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major < minimum[0] || (major === minimum[0] && minor < minimum[1]);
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
  /** Note the agent's activity in a running turn's marker, for recovery after a stop. */
  touch(project: ProposalProject, proposalId: string): Promise<void>;
  /**
   * Put the pre-turn tree back. Refused with `proposal-conflict` when files changed after the
   * turn, unless `overwrite` is true: the only way Frisket overwrites later edits.
   */
  discard(
    project: ProposalProject,
    proposalId: string,
    options?: { readonly overwrite?: boolean },
  ): Promise<void>;
  compare(project: ProposalProject, proposalId: string, show: ProposalView): Promise<Proposal>;
}

/**
 * The keys of `git config -z --show-scope --get-regexp` output, with their scope. Each record is
 * the scope, a NUL, then the key, a newline and the value (no newline for a key without one),
 * and a NUL: a key may hold spaces (`[filter "a b"]`), so nothing is split on whitespace.
 */
export function scopedConfigKeys(output: Buffer): { scope: string; key: string }[] {
  const fields = output.toString('utf8').split('\0');
  const keys: { scope: string; key: string }[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const scope = fields[index] ?? '';
    const record = fields[index + 1] ?? '';
    const newline = record.indexOf('\n');
    keys.push({ scope, key: newline === -1 ? record : record.slice(0, newline) });
  }
  return keys;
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

const unsafeGitFolder = (): ProjectOperationError =>
  new ProjectOperationError(
    'unsafe-location',
    "The project's git folder (.git/info/exclude) is a link; Frisket does not write through it.",
  );

const unsafeData = (): ProjectOperationError =>
  new ProjectOperationError(
    'unsafe-location',
    'The project data folder (.frisket/proposals) is a link or not a folder.',
  );

export function createProposalStore(deps: ProposalStoreDeps): ProposalStore {
  const git = bounded(deps.git);
  const snapshot: SnapshotDeps = { git, platform: deps.platform ?? process.platform };
  const newId = deps.newId ?? randomUUID;
  const locks = new Map<string, Promise<unknown>>();
  const clock = deps.wallClock ?? wallClock;
  let versionOnce: Promise<string> | undefined;
  /** The git version, read once per store. */
  const gitVersionOf = (root: string): Promise<string> => {
    versionOnce ??= (
      deps.gitVersion ?? (async () => (await git.run(root, ['--version'])).toString('utf8'))
    )();
    return versionOnce;
  };

  /** Run proposal work for one project folder one call at a time. */
  const locked = <T>(root: string, work: () => Promise<T>): Promise<T> => {
    const previous = locks.get(root) ?? Promise.resolve();
    const run = (): Promise<T> => withDeadline(work);
    const next = previous.then(run, run);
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

  /**
   * Every proposal folder's meta. A folder with no `proposal.json` is `null`: its turn never
   * started. A record that cannot be read or parsed (or comes from another Frisket version) is a
   * `failed` proposal rebuilt from the base ref, so it is never dropped while that ref exists.
   * Links are skipped.
   */
  async function readAll(project: ProposalProject): Promise<{ id: string; meta: Meta | null }[]> {
    const { root } = project;
    const parent = await proposalsDir(root, false);
    if (parent === null) return [];
    const all: { id: string; meta: Meta | null }[] = [];
    const entries = await readdir(parent, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || !ProposalIdSchema.safeParse(entry.name).success) continue;
      let text: string;
      try {
        text = await readFile(join(parent, entry.name, META_FILE), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          all.push({ id: entry.name, meta: null });
          continue;
        }
        text = '';
      }
      let parsed: Meta | null = null;
      try {
        const result = MetaSchema.safeParse(JSON.parse(text));
        if (result.success && result.data.id === entry.name) parsed = result.data;
      } catch {
        // Not JSON: rebuilt below.
      }
      all.push({ id: entry.name, meta: parsed ?? (await rebuilt(project, entry.name)) });
    }
    return all;
  }

  /**
   * A proposal whose record cannot be trusted, rebuilt as `failed` from its base ref with the
   * given reason. With no reliable time, its Discard needs `overwrite`. Null (and the folder is
   * removed) only when the base ref is gone too: then there is nothing to restore from.
   */
  async function rebuilt(
    project: ProposalProject,
    id: string,
    reason = 'The proposal record could not be read (it is damaged or from another Frisket version)',
  ): Promise<Meta | null> {
    const base = await refValue(project.root, refOf(id, 'base'));
    if (base === '') {
      deps.log?.(`sidecar: proposal ${id} has no readable record and no snapshot; removing it`);
      await remove(project.root, id);
      return null;
    }
    const meta: Meta = {
      version: META_VERSION,
      id,
      projectId: project.id,
      state: 'failed',
      prompt: '',
      createdAt: deps.now().toISOString(),
      view: 'proposed',
      baseTree: base,
      baseHead: null,
      keptFolders: [],
      excludeText: await readLocalExclude(git, project.root),
      proposedTree: null,
      files: [],
      patchTruncated: false,
      changesIgnoreRules: false,
      capturedAt: null,
      lastActivityAt: null,
      recovered: false,
      editedAfter: null,
      applyingCommit: null,
      applyingParent: null,
      failure: `${reason.replace(/\.$/, '')}; discarding it restores the files from before the turn.`,
    };
    await writeMeta(project.root, meta);
    // The base ref is the only thing kept: a stale proposed ref must not outlive the record.
    await git.run(project.root, ['update-ref', '-d', refOf(id, 'proposed')]).catch(() => undefined);
    return meta;
  }

  async function remove(root: string, id: string): Promise<void> {
    for (const side of ['base', 'proposed'] as const) {
      await git.run(root, ['update-ref', '-d', refOf(id, side)]).catch(() => undefined);
    }
    const dir = await dirOf(root, id);
    if (dir !== null) await rm(dir, { recursive: true, force: true });
  }

  async function metaOf(project: ProposalProject, id: string): Promise<Meta> {
    const found = (await readAll(project)).find((entry) => entry.id === id)?.meta;
    if (found === undefined || found === null || found.state === 'running') {
      throw new ProjectOperationError('unknown-proposal', 'No proposal with this id is waiting.');
    }
    await assertRecordMatches(project.root, found);
    return found;
  }

  async function refValue(root: string, ref: string): Promise<string> {
    const output = await git.run(root, ['rev-parse', '-q', '--verify', ref], {
      allowExitCodes: [1],
    });
    return output.toString('utf8').trim();
  }

  /**
   * `proposal.json` sits in the project folder, where the agent can write. Its tree ids must
   * match the refs Frisket wrote, or nothing is restored or committed from it.
   */
  async function assertRecordMatches(root: string, meta: Meta): Promise<void> {
    const base = await refValue(root, refOf(meta.id, 'base'));
    const proposed =
      meta.proposedTree === null ? null : await refValue(root, refOf(meta.id, 'proposed'));
    if (base !== meta.baseTree || (proposed !== null && proposed !== meta.proposedTree)) {
      throw conflict(
        'The proposal record no longer matches its saved snapshot; it was changed outside Frisket',
        [],
      );
    }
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
      recovered: meta.recovered,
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

  /**
   * Capture the tree now as the proposed side of a running (or failed) marker. A recovered turn
   * ended at its last recorded activity, not now: later edits are the person's.
   */
  async function capture(root: string, running: Meta, recovered = false): Promise<Proposal | null> {
    // The wall clock, not the injected one: it is compared with file modification times.
    const endedAt = recovered
      ? (running.lastActivityAt ?? running.createdAt)
      : clock().toISOString();
    const meta: Meta = {
      ...running,
      capturedAt: endedAt,
      recovered,
      editedAfter: recovered ? endedAt : null,
    };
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
        [
          'diff-tree',
          '-p',
          '--binary',
          '--no-renames',
          '--no-textconv',
          '--no-ext-diff',
          meta.baseTree,
          proposedTree,
        ],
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

  /**
   * The changes of a proposal. A failed one is captured again first, without needing every file
   * to hash: a file that cannot be read counts as changed, so Discard rewrites it from the
   * pre-turn tree, or removes it when the turn created it.
   */
  async function changesOf(root: string, meta: Meta): Promise<TreeChange[]> {
    if (meta.proposedTree !== null) {
      return diffTrees(git, root, meta.baseTree, meta.proposedTree);
    }
    const unreadable = new Set<string>();
    const dir = await requireDir(root, meta.id);
    const proposed = await snapshotTree(snapshot, root, join(dir, INDEX_FILE), {
      basePaths: await pathsOf(git, root, meta.baseTree),
      rules: await rulesOf(root, meta),
      unreadable,
    });
    const changes = await diffTrees(git, root, meta.baseTree, proposed);
    const base = await entriesAt(git, root, meta.baseTree);
    for (const path of unreadable) {
      const [mode = '', oid = ''] = base.get(path)?.split(' ') ?? [];
      changes.push({
        path,
        before: mode === '' ? null : { mode, oid },
        after: { mode: '100644', oid: UNREADABLE },
      });
    }
    return changes;
  }

  /**
   * For a failed proposal, which holds no after-turn tree to compare with: refuse when a changed
   * path was modified (or had its permissions changed) after the turn ended.
   */
  async function assertNotEditedSince(
    root: string,
    time: string | null,
    changes: readonly TreeChange[],
  ) {
    const since = time === null ? Number.NEGATIVE_INFINITY : Date.parse(time) - EDIT_TIME_SLACK_MS;
    const edited: string[] = [];
    for (const { path } of changes) {
      try {
        const info = await lstat(diskPath(root, path));
        if (info.mtimeMs > since || info.ctimeMs > since) edited.push(path);
      } catch {
        // Gone or under a missing folder: nothing on disk to protect.
      }
    }
    if (edited.length > 0) throw conflict('These files changed after the turn', edited);
  }

  /**
   * Refuse to rewrite a path the person changed after the turn: each changed path must still
   * hold the bytes of the side the proposal shows (either side while it is switching).
   */
  async function assertUntouched(root: string, meta: Meta, changes: readonly TreeChange[]) {
    if (meta.proposedTree === null) {
      await assertNotEditedSince(root, meta.capturedAt, changes);
      return;
    }
    // A recovered capture may hold edits made after the turn, so its bytes prove nothing until
    // Frisket itself rewrote the files.
    if (meta.editedAfter !== null) await assertNotEditedSince(root, meta.editedAfter, changes);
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
    // The files now hold what Frisket wrote, so the byte check alone guards them.
    const next: Meta = { ...meta, view, editedAfter: null };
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
    // `.git`, `.git/info` and the file itself must not be links: the append never leaves the
    // project's own git folder.
    for (const path of [join(root, '.git'), dirname(file)]) {
      try {
        const info = await lstat(path);
        if (info.isSymbolicLink() || !info.isDirectory()) throw unsafeGitFolder();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (path !== dirname(file)) throw unsafeGitFolder();
        await mkdir(path);
      }
    }
    // One handle for the read and the append, opened without following a link where the
    // platform can; elsewhere the opened path is checked before anything is written.
    const noFollow = (constants as Partial<typeof constants>).O_NOFOLLOW;
    let handle;
    try {
      handle = await open(
        file,
        constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | (noFollow ?? 0),
        0o644,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw unsafeGitFolder();
      throw error;
    }
    try {
      // A hard link shares the file with another path, possibly outside the project.
      const info = await handle.stat();
      if (!info.isFile() || info.nlink > 1) throw unsafeGitFolder();
      if (noFollow === undefined && (await lstat(file)).isSymbolicLink()) throw unsafeGitFolder();
      const current = await handle.readFile('utf8');
      if (current.split(/\r?\n/).includes(EXCLUDE_LINE)) return;
      const separator = current === '' || current.endsWith('\n') ? '' : '\n';
      await handle.appendFile(`${separator}${EXCLUDE_LINE}\n`);
    } finally {
      await handle.close();
    }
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
    // The person's index now matches the new commit for the changed paths. Writing their index
    // makes git recheck entries it cannot trust by timestamp, through the attributes' filters.
    // Every filter driver the project's own config defines is blanked for this one call (on any
    // git), and on git 2.40 or later attributes are also read from the empty tree. Drivers in the
    // person's global or system config (git-lfs) stay as they set them.
    const blanked = (await projectFilterNames(root)).flatMap((name) =>
      ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((setting) => [
        '-c',
        `filter.${name}.${setting}`,
      ]),
    );
    const env: Record<string, string> = {};
    if (!isOlderGit(await gitVersionOf(root), ATTR_SOURCE_GIT)) {
      env.GIT_ATTR_SOURCE = (
        await git.run(root, ['hash-object', '-t', 'tree', '-w', '--stdin'], { input: '' })
      )
        .toString('utf8')
        .trim();
    }
    await git.run(root, [...blanked, 'update-index', '-z', '--index-info'], {
      input: indexInfoOf(changes),
      env,
    });
    await remove(root, meta.id);
  }

  /** The names of the filter drivers the project's own config defines (names may hold dots). */
  async function projectFilterNames(root: string): Promise<string[]> {
    const names = new Set<string>();
    for (const key of await projectConfigKeys(root, '^filter\\.')) {
      const name = key.slice('filter.'.length, key.lastIndexOf('.'));
      if (name === '') continue;
      if (name.includes('=')) {
        // `-c` cannot name it, so it could not be blanked: refuse rather than run it.
        throw new GitError(
          'git-failed',
          `This project's git config defines a filter named ${name}, which Frisket cannot switch off; remove it from the project's git settings.`,
        );
      }
      names.add(name);
    }
    return [...names];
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

  /** The keys in the project's own (local or worktree) config that match `pattern`. */
  async function projectConfigKeys(root: string, pattern: string): Promise<string[]> {
    // With --show-scope a file pulled in by an include reports the scope of the file that
    // includes it, so an include from .git/config counts as the project's own.
    const output = await git.run(root, ['config', '-z', '--show-scope', '--get-regexp', pattern], {
      allowExitCodes: [1],
    });
    return scopedConfigKeys(output)
      .filter(({ scope }) => scope === 'local' || scope === 'worktree')
      .map(({ key }) => key);
  }

  /**
   * Refuse to Apply when it would run a signing program the project's own git config names:
   * Frisket never runs those, and the agent can write that config. Signing set up in the
   * person's global or system config still applies.
   */
  async function assertNoProjectSigner(root: string): Promise<void> {
    const signers = await projectConfigKeys(
      root,
      '^gpg\\.(program|openpgp\\.program|x509\\.program|ssh\\.program|ssh\\.defaultkeycommand)$',
    );
    if (signers.length > 0) {
      throw new GitError(
        'git-failed',
        `This project's git config names a signing program (${signers.join(', ')}); Frisket does not run programs a project's own config names. Remove it from the project's config or commit by hand.`,
      );
    }
  }

  /** HEAD's tree (or none) with every changed path set to its after-turn entry. */
  async function treeOnTop(
    root: string,
    meta: Meta,
    head: string | null,
    changes: readonly TreeChange[],
  ) {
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
    return tree;
  }

  /**
   * Before finishing an Apply cut short, check the commit HEAD points at is the one Frisket made:
   * its parent is the HEAD it was made on, and its tree is that HEAD plus the turn's changes.
   */
  async function assertOwnCommit(
    root: string,
    meta: Meta,
    commit: string,
    changes: readonly TreeChange[],
  ) {
    const [line = ''] = (await git.run(root, ['rev-list', '--parents', '-n', '1', commit]))
      .toString('utf8')
      .trim()
      .split('\n');
    const parents = line.split(' ').slice(1);
    const parent = parents[0] ?? null;
    const tree = (await git.run(root, ['rev-parse', `${commit}^{tree}`])).toString('utf8').trim();
    if (
      parents.length > 1 ||
      parent !== meta.applyingParent ||
      tree !== (await treeOnTop(root, meta, parent, changes))
    ) {
      throw conflict('HEAD is not the commit this proposal started; check the history', []);
    }
  }

  async function commitTree(root: string, meta: Meta, tree: string, head: string | null) {
    await assertNoProjectSigner(root);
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
        for (const { id, meta } of await readAll(project)) {
          if (meta === null) {
            // A folder with no record: its turn crashed before the marker was written, so
            // nothing ran yet.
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
            capturedAt: null,
            // The wall clock: compared with file times if the turn has to be recovered.
            lastActivityAt: clock().toISOString(),
            recovered: false,
            editedAfter: null,
            applyingCommit: null,
            applyingParent: null,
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
        const meta = (await readAll(project)).find((entry) => entry.id === proposalId)?.meta;
        if (meta?.state !== 'running') return null;
        await assertRecordMatches(project.root, meta);
        return capture(project.root, meta);
      }),

    touch: (project, proposalId) =>
      locked(project.root, async () => {
        const meta = (await readAll(project)).find((entry) => entry.id === proposalId)?.meta;
        if (meta?.state !== 'running') return;
        await writeMeta(project.root, { ...meta, lastActivityAt: clock().toISOString() });
      }),

    abandonTurn: (project, proposalId) =>
      locked(project.root, () => remove(project.root, proposalId)),

    recover: (project, live) =>
      locked(project.root, async () => {
        for (const { id, meta } of await readAll(project)) {
          if (live.has(id)) continue;
          if (meta === null) {
            await remove(project.root, id);
          } else if (meta.state === 'running') {
            deps.log?.(`sidecar: keeping an interrupted turn as proposal ${id}`);
            try {
              await assertRecordMatches(project.root, meta);
            } catch (error) {
              // A marker whose record does not match its snapshot would lock the project for
              // good: keep it as failed, rebuilt from the base ref, so it can be discarded.
              await rebuilt(project, id, error instanceof Error ? error.message : String(error));
              continue;
            }
            // A failed capture is recorded as `failed`; the open goes on.
            await capture(project.root, meta, true).catch(() => undefined);
          }
        }
      }),

    list: (project) =>
      locked(project.root, async () => {
        const all = await readAll(project);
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
          const changes = await changesOf(root, meta);
          await assertOwnCommit(root, meta, head, changes);
          await finishApply(root, meta, changes);
          return { commit: head };
        }
        meta = await show(root, meta, 'proposed');
        const changes = await changesOf(root, meta);
        const paths = changes.map(({ path }) => path);
        await assertApplicable(root, meta, head, paths);
        // The commit holds exactly the turn's paths, as they were on disk after the turn, on top
        // of HEAD; other uncommitted work in the folder stays uncommitted.
        const tree = await treeOnTop(root, meta, head, changes);
        const commit = await commitTree(root, meta, tree, head);
        await writeMeta(root, { ...meta, applyingCommit: commit, applyingParent: head });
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

    discard: (project, proposalId, options = {}) =>
      locked(project.root, async () => {
        const meta = await metaOf(project, proposalId);
        const changes = await changesOf(project.root, meta);
        if (options.overwrite !== true) await assertUntouched(project.root, meta, changes);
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
