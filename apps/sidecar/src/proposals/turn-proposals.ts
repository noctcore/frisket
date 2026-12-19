import type { Proposal, ProposalView } from '@frisket/contracts';
import type { ProviderSession, TurnHandle } from '@frisket/providers';

import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';

import { ProjectOperationError } from '../projects/errors.ts';
import type { ProjectsHost } from '../projects/projects-host.ts';
import { withDeadline, withFreshDeadline } from './deadline.ts';
import type { ProposalProject, ProposalStore } from './proposal-store.ts';

/** True when `target` is `root` or inside it (both already real paths). */
function isSameOrInside(target: string, root: string): boolean {
  const between = relative(root, target);
  return between === '' || (!between.startsWith('..') && !isAbsolute(between));
}

/**
 * Ties agent turns to proposals. A session whose working directory is a known project folder
 * (compared by folder identity, never by spelling) runs every turn against a snapshot of that
 * folder, and the turn ends as a proposal when it changed anything. Sessions anywhere else run
 * turns as before.
 */
export interface TurnProposals {
  /** Remember which project, if any, a new session works in. */
  attachSession(sessionId: string, cwd: string): Promise<void>;
  detachSession(sessionId: string): void;
  /** Send a turn, wrapped in a proposal when the session works in a project. */
  send(sessionId: string, session: ProviderSession, text: string): Promise<TurnHandle>;
  /** Recover what a crashed turn left in the project; never fails the open. */
  recover(projectId: string): Promise<void>;
  list(projectId: string): Promise<Proposal[]>;
  apply(projectId: string, proposalId: string): Promise<{ commit: string }>;
  /** `overwrite` writes the pre-turn side over edits made after the turn (see the contract). */
  discard(projectId: string, proposalId: string, overwrite?: boolean): Promise<void>;
  compare(projectId: string, proposalId: string, show: ProposalView): Promise<Proposal>;
}

export interface TurnProposalsDeps {
  readonly projects: Pick<ProjectsHost, 'list'>;
  readonly store: ProposalStore;
  readonly log?: (message: string) => void;
  /** `stat` with bigint fields; injected so a test can report a file system without inodes. */
  readonly stat?: (path: string) => Promise<{ readonly dev: bigint; readonly ino: bigint }>;
  /** The native realpath; injected for the same tests. */
  readonly realpath?: (path: string) => Promise<string>;
  /** Called after a turn's proposal is captured or found empty; for tests. */
  readonly onCaptured?: (proposal: Proposal | null) => void;
}

export function createTurnProposals(deps: TurnProposalsDeps): TurnProposals {
  const { store } = deps;
  const log = deps.log ?? (() => undefined);
  const sessionProjects = new Map<string, ProposalProject>();
  const live = new Set<string>();
  const statOf = deps.stat ?? ((path: string) => stat(path, { bigint: true }));
  const realpathOf = deps.realpath ?? realpath;

  async function projectOf(projectId: string): Promise<ProposalProject> {
    const entry = (await deps.projects.list()).find(
      (candidate) => candidate.id === projectId && candidate.status === 'available',
    );
    if (entry?.status !== 'available') {
      throw new ProjectOperationError('unknown-project', 'No project with this id is known.');
    }
    return { id: entry.id, root: entry.rootPath };
  }

  async function settled(projectId: string): Promise<ProposalProject> {
    const project = await projectOf(projectId);
    await store.recover(project, live);
    return project;
  }

  return {
    async attachSession(sessionId, cwd) {
      let info;
      try {
        info = await statOf(cwd);
      } catch {
        // A folder that does not exist is no project's folder.
        return;
      }
      const available = (await deps.projects.list()).flatMap((entry) =>
        entry.status === 'available' ? [entry] : [],
      );
      if (info.ino === 0n) {
        // Without an inode the folder cannot be matched by identity. A session in (or inside) a
        // project must never run turns without proposals, so that one is refused; any other
        // folder runs as before.
        const real = await realpathOf(cwd);
        for (const entry of available) {
          const root = await realpathOf(entry.rootPath).catch(() => null);
          if (root !== null && isSameOrInside(real, root)) {
            throw new ProjectOperationError(
              'unsafe-location',
              'This project is on a file system Frisket cannot identify folders on.',
            );
          }
        }
        return;
      }
      const identity = `${String(info.dev)}:${String(info.ino)}`;
      for (const entry of available) {
        const root = await statOf(entry.rootPath).catch(() => null);
        if (
          root !== null &&
          root.ino !== 0n &&
          `${String(root.dev)}:${String(root.ino)}` === identity
        ) {
          sessionProjects.set(sessionId, { id: entry.id, root: entry.rootPath });
          return;
        }
      }
    },

    detachSession(sessionId) {
      sessionProjects.delete(sessionId);
    },

    async send(sessionId, session, text) {
      const project = sessionProjects.get(sessionId);
      if (project === undefined) return session.send({ text });
      const proposalId = await withDeadline(() => store.beginTurn(project, text));
      let handle: TurnHandle;
      try {
        handle = session.send({ text });
      } catch (error) {
        await store.abandonTurn(project, proposalId);
        throw error;
      }
      live.add(proposalId);
      void handle.finished
        .then(() => withFreshDeadline(() => store.finishTurn(project, proposalId)))
        .then(
          (proposal) => {
            deps.onCaptured?.(proposal);
          },
          (error: unknown) => {
            // The marker stays, so the next open recovers the turn as a proposal.
            log(`sidecar: capturing turn ${String(handle.turnId)} failed: ${String(error)}`);
            deps.onCaptured?.(null);
          },
        )
        .finally(() => live.delete(proposalId));
      return handle;
    },

    async recover(projectId) {
      try {
        const project = await projectOf(projectId);
        await withDeadline(() => store.recover(project, live));
      } catch (error) {
        log(`sidecar: recovering proposals failed: ${String(error)}`);
      }
    },

    // Each method first turns a marker no live turn owns into a proposal, so a stuck turn can
    // always be discarded. Both steps share one deadline.
    list: (projectId) => withDeadline(async () => store.list(await settled(projectId))),
    apply: (projectId, proposalId) =>
      withDeadline(async () => store.apply(await settled(projectId), proposalId)),
    discard: (projectId, proposalId, overwrite = false) =>
      withDeadline(async () => store.discard(await settled(projectId), proposalId, { overwrite })),
    compare: (projectId, proposalId, show) =>
      withDeadline(async () => store.compare(await settled(projectId), proposalId, show)),
  };
}
