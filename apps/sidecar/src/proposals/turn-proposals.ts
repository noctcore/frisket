import type { Proposal, ProposalView } from '@frisket/contracts';
import type { ProviderSession, TurnHandle } from '@frisket/providers';

import { stat } from 'node:fs/promises';

import { ProjectOperationError } from '../projects/errors.ts';
import { identityOf } from '../projects/identity.ts';
import type { ProjectsHost } from '../projects/projects-host.ts';
import type { ProposalProject, ProposalStore } from './proposal-store.ts';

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
  discard(projectId: string, proposalId: string): Promise<void>;
  compare(projectId: string, proposalId: string, show: ProposalView): Promise<Proposal>;
}

export interface TurnProposalsDeps {
  readonly projects: Pick<ProjectsHost, 'list'>;
  readonly store: ProposalStore;
  readonly log?: (message: string) => void;
  /** Called after a turn's proposal is captured or found empty; for tests. */
  readonly onCaptured?: (proposal: Proposal | null) => void;
}

export function createTurnProposals(deps: TurnProposalsDeps): TurnProposals {
  const { store } = deps;
  const log = deps.log ?? (() => undefined);
  const sessionProjects = new Map<string, ProposalProject>();
  const live = new Set<string>();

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
        info = await stat(cwd, { bigint: true });
      } catch {
        // A folder that does not exist is no project's folder.
        return;
      }
      if (info.ino === 0n) {
        // Without an inode the folder cannot be matched to a project, and a turn in a project
        // must never run without a proposal: refuse instead of guessing from the spelling.
        throw new ProjectOperationError(
          'unsafe-location',
          'This folder is on a file system Frisket cannot identify folders on.',
        );
      }
      const identity = await identityOf(cwd);
      for (const entry of await deps.projects.list()) {
        if (entry.status !== 'available') continue;
        if ((await identityOf(entry.rootPath).catch(() => null)) === identity) {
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
      const proposalId = await store.beginTurn(project, text);
      let handle: TurnHandle;
      try {
        handle = session.send({ text });
      } catch (error) {
        await store.abandonTurn(project, proposalId);
        throw error;
      }
      live.add(proposalId);
      void handle.finished
        .then(() => store.finishTurn(project, proposalId))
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
        await store.recover(await projectOf(projectId), live);
      } catch (error) {
        log(`sidecar: recovering proposals failed: ${String(error)}`);
      }
    },

    // Each method first turns a marker no live turn owns into a proposal, so a stuck turn can
    // always be discarded.
    list: async (projectId) => store.list(await settled(projectId)),
    apply: async (projectId, proposalId) => store.apply(await settled(projectId), proposalId),
    discard: async (projectId, proposalId) => store.discard(await settled(projectId), proposalId),
    compare: async (projectId, proposalId, show) =>
      store.compare(await settled(projectId), proposalId, show),
  };
}
