import {
  PROPOSAL_PATCH_MAX_LENGTH,
  type Proposal,
  type ProposalFile,
  ProposalIdSchema,
  type ProposalView,
} from '@frisket/contracts';
import { PROJECT_LAYOUT } from '@frisket/core';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';

import { writeFileAtomic } from '../fs/atomic-write.ts';
import { ProjectOperationError } from '../projects/errors.ts';
import { GitError, type GitCommand } from '../projects/git.ts';
import {
  assertRepositoryRoot,
  diffTrees,
  indexInfoOf,
  patchBetween,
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
const META_VERSION = 1;
const EXCLUDE_LINE = `/${PROJECT_LAYOUT.proposals.join('/')}/`;
const SUBJECT_MAX_LENGTH = 64;
const BODY_PROMPT_MAX_LENGTH = 2_000;
/** The identity Apply commits with when the person has none set in git. */
const FALLBACK_IDENTITY = { name: 'Frisket', email: 'frisket@localhost' } as const;

/**
 * What `.frisket/proposals/<id>/proposal.json` holds. `running` is the in-flight marker: it is
 * written before the turn starts, so a crash mid turn leaves it behind with the pre-turn tree.
 */
const MetaSchema = z.object({
  version: z.literal(META_VERSION),
  id: ProposalIdSchema,
  projectId: z.string(),
  state: z.enum(['running', 'pending']),
  prompt: z.string(),
  createdAt: z.iso.datetime(),
  view: z.enum(['proposed', 'pre-turn']),
  baseTree: z.string().regex(/^[0-9a-f]{40,64}$/),
  proposedTree: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .nullable(),
  files: z.array(z.object({ path: z.string(), change: z.enum(['added', 'modified', 'deleted']) })),
});
type Meta = z.infer<typeof MetaSchema>;

export interface ProposalStoreDeps {
  readonly git: GitCommand;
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
  /** Capture the tree after the turn. A turn that changed nothing leaves no proposal. */
  finishTurn(project: ProposalProject, proposalId: string): Promise<Proposal | null>;
  /** Drop a marker whose turn never started. */
  abandonTurn(project: ProposalProject, proposalId: string): Promise<void>;
  /**
   * Turn every marker a crashed turn left behind into a pending proposal, so the person can
   * still discard back to the pre-turn tree. `live` names turns still running in this process.
   */
  recover(project: ProposalProject, live: ReadonlySet<string>): Promise<void>;
  list(project: ProposalProject): Promise<Proposal[]>;
  apply(project: ProposalProject, proposalId: string): Promise<{ commit: string }>;
  discard(project: ProposalProject, proposalId: string): Promise<void>;
  compare(project: ProposalProject, proposalId: string, show: ProposalView): Promise<Proposal>;
}

const proposalsDir = (root: string): string => join(root, ...PROJECT_LAYOUT.proposals);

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

  const dirOf = (root: string, id: string): string => join(proposalsDir(root), id);
  const refOf = (id: string, side: 'base' | 'proposed'): string =>
    `refs/frisket/proposals/${id}/${side}`;

  const writeMeta = (root: string, meta: Meta): Promise<void> =>
    writeFileAtomic(join(dirOf(root, meta.id), META_FILE), `${JSON.stringify(meta, null, 2)}\n`);

  /** Every proposal folder's meta; a folder without a readable meta is `null`. */
  async function readAll(root: string): Promise<{ id: string; meta: Meta | null }[]> {
    let names: string[];
    try {
      names = await readdir(proposalsDir(root));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const all: { id: string; meta: Meta | null }[] = [];
    for (const name of names.sort()) {
      if (!ProposalIdSchema.safeParse(name).success) continue;
      let meta: Meta | null;
      try {
        const parsed = MetaSchema.safeParse(
          JSON.parse(await readFile(join(dirOf(root, name), META_FILE), 'utf8')),
        );
        meta = parsed.success && parsed.data.id === name ? parsed.data : null;
      } catch {
        meta = null;
      }
      all.push({ id: name, meta });
    }
    return all;
  }

  async function remove(root: string, id: string): Promise<void> {
    for (const side of ['base', 'proposed'] as const) {
      await git(root, ['update-ref', '-d', refOf(id, side)]).catch(() => undefined);
    }
    await rm(dirOf(root, id), { recursive: true, force: true });
  }

  async function pendingMeta(project: ProposalProject, id: string): Promise<Meta> {
    const found = (await readAll(project.root)).find((entry) => entry.id === id)?.meta;
    if (found?.state !== 'pending' || found.proposedTree === null) {
      throw new ProjectOperationError('unknown-proposal', 'No proposal with this id is waiting.');
    }
    return found;
  }

  async function toWire(root: string, meta: Meta): Promise<Proposal> {
    let patch: string;
    try {
      patch = await readFile(join(dirOf(root, meta.id), PATCH_FILE), 'utf8');
    } catch {
      patch = '';
    }
    const patchTruncated = patch.length > PROPOSAL_PATCH_MAX_LENGTH;
    return {
      id: meta.id,
      projectId: meta.projectId,
      prompt: meta.prompt,
      createdAt: meta.createdAt,
      view: meta.view,
      files: meta.files,
      patch: patchTruncated ? patch.slice(0, PROPOSAL_PATCH_MAX_LENGTH) : patch,
      patchTruncated,
    };
  }

  /** Capture the tree now as the proposed side of a running marker. */
  async function capture(root: string, meta: Meta): Promise<Proposal | null> {
    const indexFile = join(dirOf(root, meta.id), INDEX_FILE);
    const proposedTree = await snapshotTree(snapshot, root, indexFile);
    const changes = await diffTrees(git, root, meta.baseTree, proposedTree);
    if (changes.length === 0) {
      await remove(root, meta.id);
      return null;
    }
    await git(root, ['update-ref', refOf(meta.id, 'proposed'), proposedTree]);
    await writeFile(
      join(dirOf(root, meta.id), PATCH_FILE),
      await patchBetween(git, root, meta.baseTree, proposedTree),
    );
    const pending: Meta = {
      ...meta,
      state: 'pending',
      view: 'proposed',
      proposedTree,
      files: changes.map((change) => ({ path: change.path, change: changeOf(change) })),
    };
    await writeMeta(root, pending);
    return toWire(root, pending);
  }

  async function changesOf(root: string, meta: Meta): Promise<TreeChange[]> {
    return diffTrees(git, root, meta.baseTree, meta.proposedTree ?? meta.baseTree);
  }

  async function show(root: string, meta: Meta, view: ProposalView): Promise<Meta> {
    if (meta.view === view) return meta;
    await restoreSide(
      snapshot,
      root,
      await changesOf(root, meta),
      view === 'proposed' ? 'after' : 'before',
    );
    const next: Meta = { ...meta, view };
    await writeMeta(root, next);
    return next;
  }

  /**
   * Keep the proposal folders out of the person's own `git status` and `git add`, through the
   * repository's local exclude file (never a committed `.gitignore`).
   */
  async function excludeProposals(root: string): Promise<void> {
    const path = (await git(root, ['rev-parse', '--git-path', 'info/exclude']))
      .toString('utf8')
      .trim();
    const file = isAbsolute(path) ? path : join(root, path);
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

  async function headCommit(root: string): Promise<string | null> {
    try {
      return (await git(root, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']))
        .toString('utf8')
        .trim();
    } catch (error) {
      if (error instanceof GitError && error.code === 'git-failed') return null;
      throw error;
    }
  }

  /** The person's git identity, or Frisket's for any part they have not set. */
  async function identityEnv(root: string): Promise<Record<string, string>> {
    const read = async (key: string): Promise<string | null> => {
      try {
        const value = (await git(root, ['config', '--get', key])).toString('utf8').trim();
        return value === '' ? null : value;
      } catch {
        return null;
      }
    };
    const env: Record<string, string> = {};
    if ((await read('user.name')) === null) {
      env.GIT_AUTHOR_NAME = FALLBACK_IDENTITY.name;
      env.GIT_COMMITTER_NAME = FALLBACK_IDENTITY.name;
    }
    if ((await read('user.email')) === null) {
      env.GIT_AUTHOR_EMAIL = FALLBACK_IDENTITY.email;
      env.GIT_COMMITTER_EMAIL = FALLBACK_IDENTITY.email;
    }
    return env;
  }

  return {
    beginTurn: (project, prompt) =>
      locked(project.root, async () => {
        await assertRepositoryRoot(git, project.root);
        await excludeProposals(project.root);
        for (const { id, meta } of await readAll(project.root)) {
          if (meta === null) {
            // A folder from a turn that crashed before its marker was written: nothing ran yet.
            await remove(project.root, id);
            continue;
          }
          throw new ProjectOperationError(
            'proposal-pending',
            meta.state === 'pending'
              ? 'Apply or discard the waiting proposal before the next turn.'
              : 'A turn is still running in this project.',
          );
        }
        const id = newId();
        await mkdir(dirOf(project.root, id), { recursive: true });
        try {
          const baseTree = await snapshotTree(
            snapshot,
            project.root,
            join(dirOf(project.root, id), INDEX_FILE),
          );
          await git(project.root, ['update-ref', refOf(id, 'base'), baseTree]);
          await writeMeta(project.root, {
            version: META_VERSION,
            id,
            projectId: project.id,
            state: 'running',
            prompt,
            createdAt: deps.now().toISOString(),
            view: 'proposed',
            baseTree,
            proposedTree: null,
            files: [],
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
            await capture(project.root, meta);
          }
        }
      }),

    list: (project) =>
      locked(project.root, async () => {
        const all = await readAll(project.root);
        const pending = all.flatMap(({ meta }) => (meta?.state === 'pending' ? [meta] : []));
        return Promise.all(pending.map((meta) => toWire(project.root, meta)));
      }),

    apply: (project, proposalId) =>
      locked(project.root, async () => {
        const { root } = project;
        const meta = await show(root, await pendingMeta(project, proposalId), 'proposed');
        const changes = await changesOf(root, meta);
        const indexInfo = indexInfoOf(changes);
        const head = await headCommit(root);
        // The commit holds exactly the turn's change on top of HEAD; other uncommitted work in
        // the folder stays uncommitted.
        const indexFile = join(dirOf(root, meta.id), INDEX_FILE);
        const env = { GIT_INDEX_FILE: indexFile };
        await rm(indexFile, { force: true });
        if (head !== null) await git(root, ['read-tree', head], { env });
        await git(root, ['update-index', '-z', '--index-info'], { input: indexInfo, env });
        const tree = (await git(root, ['write-tree'], { env })).toString('utf8').trim();
        const commit = (
          await git(
            root,
            ['commit-tree', tree, ...(head === null ? [] : ['-p', head]), '-F', '-'],
            {
              input: commitMessageOf(meta.prompt, meta.files),
              env: await identityEnv(root),
            },
          )
        )
          .toString('utf8')
          .trim();
        await git(root, [
          'update-ref',
          '-m',
          'frisket: apply proposal',
          'HEAD',
          commit,
          head ?? '',
        ]);
        // The person's index now matches the new commit for the changed paths.
        await git(root, ['update-index', '-z', '--index-info'], { input: indexInfo });
        await remove(root, meta.id);
        return { commit };
      }),

    discard: (project, proposalId) =>
      locked(project.root, async () => {
        const meta = await pendingMeta(project, proposalId);
        await restoreSide(snapshot, project.root, await changesOf(project.root, meta), 'before');
        await remove(project.root, meta.id);
      }),

    compare: (project, proposalId, view) =>
      locked(project.root, async () => {
        const meta = await show(project.root, await pendingMeta(project, proposalId), view);
        return toWire(project.root, meta);
      }),
  };
}
