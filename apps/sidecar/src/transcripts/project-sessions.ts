import type { SessionEvent, TranscriptLine } from '@frisket/contracts';
import { isTerminalEvent } from '@frisket/contracts';
import type { ProviderSession } from '@frisket/providers';
import { ProviderError } from '@frisket/providers';
import type { CommentRequest, SelectionContext } from '@frisket/core';

import { identityOf } from '../projects/identity.ts';
import type { ProjectsHost } from '../projects/projects-host.ts';
import type { TranscriptStore } from './transcript-store.ts';

export interface ProjectSessionsDeps {
  readonly projects: Pick<ProjectsHost, 'locate' | 'saveSession'>;
  readonly transcripts: TranscriptStore;
  readonly now: () => Date;
  readonly log: (message: string) => void;
}

/** What `prepare` found out about the project a session is about to start in. */
export interface PreparedProject {
  readonly projectId: string;
  readonly rootPath: string;
  /** The provider session to continue, or null for a new conversation. */
  readonly resumeSessionId: string | null;
  /** The person asked for a new conversation, so the transcript says where it begins. */
  readonly fresh: boolean;
}

/**
 * Ties provider sessions to projects: finds the saved session to continue, appends every event
 * (and every prompt) of a project's session to the project's transcript, and saves the
 * provider's session id in the manifest once the provider reports it.
 */
export interface ProjectSessions {
  /**
   * Check that `cwd` is the project's folder and find the session to continue (none when the
   * manifest has none, `fresh` is set, or the manifest names another provider).
   */
  prepare(
    projectId: string,
    cwd: string,
    providerId: string,
    fresh: boolean,
  ): Promise<PreparedProject>;
  /** Start recording `session`'s events; it ends when the session closes. */
  attach(prepared: PreparedProject, session: ProviderSession): void;
  /**
   * Stop recording the open sessions of a project and saving their ids, and refuse new ones,
   * until `finishRemoval`: a session that goes on, or one that starts while the project is being
   * removed, must not bring its transcript folder back.
   */
  detachProject(projectId: string): void;
  /** The removal that `detachProject` began is over (done or failed). */
  finishRemoval(projectId: string): void;
  /** Stop recording prompts for a closed session. */
  forget(sessionId: string): void;
  /** Record what the person sent in a turn of an attached session. */
  /** Record what the person sent, with the selection a command from the inspector was about. */
  recordPrompt(
    sessionId: string,
    turnId: number,
    text: string,
    selection?: SelectionContext | null,
    comments?: readonly CommentRequest[] | null,
  ): void;
}

/** A context as the transcript line holds it (its lists copied out of the read-only type). */
const wireContext = (selection: SelectionContext) => ({
  ...selection,
  styles: [...selection.styles],
  trimmed: [...selection.trimmed],
});

export function createProjectSessions(deps: ProjectSessionsDeps): ProjectSessions {
  const { projects, transcripts, log } = deps;
  const at = (): string => deps.now().toISOString();
  /** The attached sessions' writers, by Frisket session id. */
  const writers = new Map<string, (line: TranscriptLine) => void>();
  /** The attached sessions of each project. */
  const byProject = new Map<string, Set<string>>();
  /** Projects whose removal is running. */
  const removing = new Set<string>();
  const refuseRemoving = (projectId: string): void => {
    if (removing.has(projectId)) {
      throw new ProviderError('invalid-input', 'this project is being removed');
    }
  };

  return {
    async prepare(projectId, cwd, providerId, fresh) {
      refuseRemoving(projectId);
      const { rootPath, manifest } = await projects.locate(projectId);
      const [asked, actual] = await Promise.all([identityOf(cwd), identityOf(rootPath)]);
      if (asked === null || asked !== actual) {
        throw new ProviderError('invalid-input', 'cwd is not the folder of this project');
      }
      const saved = manifest.providerId === providerId ? manifest.sessionId : null;
      refuseRemoving(projectId);
      return { projectId, rootPath, resumeSessionId: fresh ? null : saved, fresh };
    },

    attach(prepared, session) {
      const { projectId, rootPath } = prepared;
      // The start passed `prepare` before the removal began: it runs, but is never recorded.
      if (removing.has(projectId)) return;
      /** The file the lines go to: the provider's id once known. Earlier lines wait for it. */
      let key: string | null = null;
      let waiting: TranscriptLine[] = [];
      const appendTo = (id: string, line: TranscriptLine): void => {
        void transcripts.append(rootPath, id, line);
      };
      const write = (line: TranscriptLine): void => {
        if (key === null) waiting.push(line);
        else appendTo(key, line);
      };
      const settle = (id: string): void => {
        key = id;
        for (const line of waiting) appendTo(id, line);
        waiting = [];
      };
      writers.set(session.id, write);
      const siblings = byProject.get(projectId) ?? new Set<string>();
      siblings.add(session.id);
      byProject.set(projectId, siblings);
      /** False once the session was forgotten or its project detached. */
      const attached = (): boolean => writers.get(session.id) === write;

      if (prepared.fresh) {
        write({
          kind: 'notice',
          at: at(),
          sessionId: session.id,
          text: 'A new chat started here.',
        });
      }
      session.onProviderSessionId((id) => {
        if (!attached()) return;
        if (key === null) settle(id);
        else key = id;
        projects.saveSession(projectId, id).catch((error: unknown) => {
          log(`sidecar: the session id was not saved in the project: ${String(error)}`);
        });
      });
      session.onEvent((event: SessionEvent) => {
        if (!attached()) return;
        write({ kind: 'event', at: at(), event });
        // A turn that ended before the provider named its conversation still gets recorded.
        if (key === null && isTerminalEvent(event)) settle(session.id);
      });
    },

    detachProject(projectId) {
      removing.add(projectId);
      for (const sessionId of byProject.get(projectId) ?? []) writers.delete(sessionId);
      byProject.delete(projectId);
    },

    finishRemoval(projectId) {
      removing.delete(projectId);
    },

    forget(sessionId) {
      writers.delete(sessionId);
      for (const ids of byProject.values()) ids.delete(sessionId);
    },

    recordPrompt(sessionId, turnId, text, selection = null, comments = null) {
      writers.get(sessionId)?.({
        kind: 'prompt',
        at: at(),
        sessionId,
        turnId,
        text,
        ...(selection === null
          ? {}
          : {
              selection: wireContext(selection),
            }),
        ...(comments === null || comments.length === 0
          ? {}
          : {
              comments: comments.map((comment) => ({
                comment: comment.comment,
                selection: wireContext(comment.selection),
              })),
            }),
      });
    },
  };
}
