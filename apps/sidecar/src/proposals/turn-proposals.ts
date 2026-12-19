import type { Proposal, ProposalsChangedEvent, ProposalView } from '@frisket/contracts';
import type { ProviderSession, TurnHandle, TurnInput } from '@frisket/providers';

import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';

import { now } from '../clock.ts';
import { ProjectOperationError } from '../projects/errors.ts';
import type { ProjectsHost } from '../projects/projects-host.ts';
import { withDeadline, withFreshDeadline } from './deadline.ts';
import type { ProposalProject, ProposalStore } from './proposal-store.ts';

/** How often a running turn's activity is written to its marker, at most. */
const ACTIVITY_INTERVAL_MS = 2_000;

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
  /**
   * Forget every session linked to a project being removed: once it is gone its proposals can
   * no longer be listed, so its sessions must not start turns that end as proposals.
   */
  detachProject(projectId: string): void;
  /**
   * Send a turn, wrapped in a proposal when the session works in a project. The proposal records
   * `text`, what the person wrote; `input` is what the agent gets when it differs (a command
   * about a selected element is sent inside its context).
   */
  send(
    sessionId: string,
    session: ProviderSession,
    text: string,
    input?: TurnInput,
  ): Promise<TurnHandle>;
  /**
   * Wait up to `ms` for captures still running, so a quit right after a turn still records it
   * as captured rather than as a marker to recover.
   */
  drain(ms: number): Promise<void>;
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
  /**
   * Whether a captured proposal is applied right away (the `apply-directly` setting), read when
   * each turn ends so a change in settings counts from the next turn.
   */
  readonly applyDirectly?: () => boolean;
  /** Tells the UI a project's proposals changed after a turn, and how Apply directly went. */
  readonly emit?: (event: ProposalsChangedEvent) => void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function createTurnProposals(deps: TurnProposalsDeps): TurnProposals {
  const { store } = deps;
  const log = deps.log ?? (() => undefined);
  const sessionProjects = new Map<string, ProposalProject>();
  const live = new Set<string>();
  /** Project folders with a turn (or its capture) in flight here, and how many. */
  const busy = new Map<string, number>();
  const captures = new Set<Promise<unknown>>();
  const statOf = deps.stat ?? ((path: string) => stat(path, { bigint: true }));
  const realpathOf = deps.realpath ?? realpath;

  /** Mark a project folder busy until the returned release is called (once). */
  function hold(root: string): () => void {
    busy.set(root, (busy.get(root) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = (busy.get(root) ?? 1) - 1;
      if (left === 0) busy.delete(root);
      else busy.set(root, left);
    };
  }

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

    async drain(ms) {
      if (captures.size === 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...captures]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, ms);
        }),
      ]);
      clearTimeout(timer);
    },

    detachSession(sessionId) {
      sessionProjects.delete(sessionId);
    },

    detachProject(projectId) {
      for (const [sessionId, project] of sessionProjects) {
        if (project.id === projectId) sessionProjects.delete(sessionId);
      }
    },

    async send(sessionId, session, text, input = { text }) {
      const project = sessionProjects.get(sessionId);
      if (project === undefined) return session.send(input);
      if ((busy.get(project.root) ?? 0) > 0) {
        // Refused at once: waiting behind a long capture would use up this request's deadline.
        throw new ProjectOperationError(
          'proposal-pending',
          'A turn is still running in this project.',
        );
      }
      const release = hold(project.root);
      let proposalId: string;
      let handle: TurnHandle;
      try {
        proposalId = await withDeadline(() => store.beginTurn(project, text));
      } catch (error) {
        release();
        throw error;
      }
      try {
        handle = session.send(input);
      } catch (error) {
        await store.abandonTurn(project, proposalId).finally(release);
        throw error;
      }
      live.add(proposalId);
      // The agent's activity goes into the marker every few seconds, so a turn recovered after
      // a stop knows when the agent last worked.
      let lastTouch = 0;
      const touch = (): Promise<void> => {
        lastTouch = now().getTime();
        return store.touch(project, proposalId).catch((error: unknown) => {
          log(`sidecar: noting turn activity failed: ${String(error)}`);
        });
      };
      const unsubscribe = session.onEvent(() => {
        if (now().getTime() - lastTouch >= ACTIVITY_INTERVAL_MS) void touch();
      });
      const capture = handle.finished
        .then(async () => {
          unsubscribe();
          await touch();
          return withFreshDeadline(() => store.finishTurn(project, proposalId));
        })
        .then(
          async (proposal) => {
            deps.onCaptured?.(proposal);
            const event: ProposalsChangedEvent = {
              type: 'proposals.changed',
              projectId: project.id,
              prompt: text,
            };
            if (proposal?.status === 'pending' && deps.applyDirectly?.() === true) {
              // Applied while the project is still held, so no turn starts on the unapplied
              // change. A refusal leaves the proposal waiting, and the reason goes to the UI.
              try {
                const { commit } = await withFreshDeadline(() => store.apply(project, proposal.id));
                event.appliedCommit = commit;
              } catch (error) {
                log(
                  `sidecar: applying turn ${String(handle.turnId)} directly failed: ${messageOf(error)}`,
                );
                event.applyError = messageOf(error);
              }
            }
            deps.emit?.(event);
          },
          (error: unknown) => {
            // The marker stays, so the next open recovers the turn as a proposal.
            log(`sidecar: capturing turn ${String(handle.turnId)} failed: ${String(error)}`);
            deps.onCaptured?.(null);
            deps.emit?.({ type: 'proposals.changed', projectId: project.id, prompt: text });
          },
        )
        .finally(() => {
          unsubscribe();
          live.delete(proposalId);
          release();
        });
      captures.add(capture);
      void capture.finally(() => captures.delete(capture));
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
