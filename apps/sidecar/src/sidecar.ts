import {
  encodeLine,
  PROTOCOL_VERSION,
  RequestEnvelopeSchema,
  type SessionEvent,
  type SidecarEvent,
  type SidecarOutbound,
  type WireError,
} from '@frisket/contracts';
import { isProviderError, type ProviderRegistry, type ProviderSession } from '@frisket/providers';
import { ZodError } from 'zod';

import { now } from './clock.ts';
import { createDevServers, type DevServers } from './devserver/dev-servers.ts';
import { createGrantStore, GrantError, type GrantStore } from './grants/grant-store.ts';
import { createHandlers, dispatch, type SettingsHost } from './handlers.ts';
import { ProjectOperationError } from './projects/errors.ts';
import { createGitPlumbing, GitError } from './projects/git.ts';
import type { ProjectsHost } from './projects/projects-host.ts';
import { createProjectSessions } from './transcripts/project-sessions.ts';
import { createTranscriptStore, type TranscriptStore } from './transcripts/transcript-store.ts';
import { createProposalStore } from './proposals/proposal-store.ts';
import { createTurnProposals } from './proposals/turn-proposals.ts';
import { SettingsFileBlockedError } from './settings/settings-store.ts';
import { InvalidParamsError } from './selection-turn.ts';
import { SIDECAR_VERSION } from './version.ts';

export interface SidecarIo {
  /** Writes one already-encoded NDJSON line to the shell. */
  readonly write: (line: string) => void;
  /** Writes a human-readable log line. Never part of the protocol. */
  readonly log: (message: string) => void;
}

export interface Sidecar {
  /** Announce readiness. Call once, after stdin is being read. */
  ready(): void;
  /** Handle one inbound line. Never throws: every failure becomes an error envelope. */
  handleLine(line: string): Promise<void>;
  /** Close every open session and stop every dev server with its process tree. */
  shutdown(): Promise<void>;
}

function wireErrorOf(error: unknown): WireError {
  if (error instanceof ZodError) {
    return {
      code: 'invalid-params',
      message: error.issues.map((issue) => issue.message).join('; '),
    };
  }
  if (error instanceof InvalidParamsError) {
    return { code: 'invalid-params', message: error.message };
  }
  if (isProviderError(error)) {
    return { code: 'provider-error', message: error.message, providerCode: error.code };
  }
  if (error instanceof SettingsFileBlockedError) {
    return { code: 'settings-error', message: error.message, settingsCode: error.code };
  }
  if (error instanceof ProjectOperationError) {
    return { code: 'project-error', message: error.message, projectCode: error.code };
  }
  if (error instanceof GitError) {
    return { code: 'project-error', message: error.message, projectCode: error.code };
  }
  if (error instanceof GrantError) {
    return { code: 'grant-invalid', message: error.message };
  }
  return { code: 'internal-error', message: internalMessage(error) };
}

/**
 * The message an unexpected failure shows the UI. Node's file system errors name absolute paths
 * (the home folder, the user name), so those go to the log in full and to the wire as their
 * errno only.
 */
function internalMessage(error: unknown): string {
  const errno = (error as NodeJS.ErrnoException | null)?.code;
  if (typeof errno === 'string' && error instanceof Error && 'syscall' in error) {
    return `a file system operation failed (${errno})`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** How long shutdown waits for captures still running; the shell allows 5 s in all. */
export const CAPTURE_DRAIN_MS = 3_000;

/**
 * The sidecar's protocol core, free of process globals so tests can drive it over fake stdio.
 * It reads request envelopes, answers each with a response or error envelope carrying the same
 * id, and forwards every session event as an event envelope.
 */
export function createSidecar(
  registry: ProviderRegistry,
  io: SidecarIo,
  settings: SettingsHost,
  projects: ProjectsHost,
  grants: GrantStore = createGrantStore({ now }),
  makeDevServers: (emit: (event: SidecarEvent) => void) => DevServers = (emit) =>
    createDevServers({
      projectRoot: (projectId) => projects.rootOf(projectId),
      emit,
    }),
  transcriptStore: TranscriptStore = createTranscriptStore({ log: io.log }),
): Sidecar {
  const send = (message: SidecarOutbound): void => {
    io.write(encodeLine(message));
  };
  const devServers = makeDevServers((event) => {
    send({ v: PROTOCOL_VERSION, kind: 'event', event });
  });
  const sessions = new Map<string, ProviderSession>();
  const turns = createTurnProposals({
    projects,
    store: createProposalStore({ git: createGitPlumbing(), now, log: io.log }),
    log: io.log,
    applyDirectly: () => settings.current().proposalMode === 'apply-directly',
    emit: (event) => {
      send({ v: PROTOCOL_VERSION, kind: 'event', event });
    },
  });
  const handlers = createHandlers(
    {
      registry,
      sessions,
      onSessionEvent: (event: SessionEvent) => {
        send({ v: PROTOCOL_VERSION, kind: 'event', event: { type: 'session.event', event } });
      },
    },
    settings,
    projects,
    grants,
    devServers,
    {
      store: transcriptStore,
      sessions: createProjectSessions({
        projects,
        transcripts: transcriptStore,
        now,
        log: io.log,
      }),
    },
    turns,
  );

  const fail = (id: string | null, error: WireError): void => {
    send({ v: PROTOCOL_VERSION, kind: 'error', id, error });
  };

  return {
    ready() {
      send({
        v: PROTOCOL_VERSION,
        kind: 'event',
        event: {
          type: 'sidecar.ready',
          protocolVersion: PROTOCOL_VERSION,
          sidecarVersion: SIDECAR_VERSION,
        },
      });
    },

    async handleLine(line) {
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        fail(null, { code: 'parse-error', message: 'the line is not valid JSON' });
        return;
      }
      const request = RequestEnvelopeSchema.safeParse(raw);
      if (!request.success) {
        const id = (raw as { id?: unknown } | null)?.id;
        const method = (raw as { method?: unknown } | null)?.method;
        const unknownMethod =
          typeof method === 'string' &&
          request.error.issues.some((issue) => issue.path[0] === 'method');
        fail(typeof id === 'string' ? id : null, {
          code: unknownMethod ? 'unknown-method' : 'invalid-request',
          message: unknownMethod ? `unknown method "${method}"` : request.error.message,
        });
        return;
      }
      const { id, method, params } = request.data;
      try {
        const result = await dispatch(handlers, method, params);
        send({ v: PROTOCOL_VERSION, kind: 'response', id, result });
      } catch (error) {
        const wire = wireErrorOf(error);
        if (wire.code === 'internal-error' || wire.code === 'settings-error') {
          // The log keeps the full error, paths included; the wire message stays path free.
          io.log(
            `sidecar: ${method} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        fail(id, wire);
      }
    },

    async shutdown() {
      const started = now().getTime();
      const open = [...sessions.values()];
      sessions.clear();
      const closed = Promise.allSettled(open.map((session) => session.close()));
      await Promise.allSettled([
        closed,
        devServers.stopAll(),
        // Closing ends each turn, which starts its capture: wait for those, well inside the
        // shell's shutdown grace, so a quit right after a turn leaves a captured proposal.
        closed.then(() => turns.drain(Math.max(0, CAPTURE_DRAIN_MS - (now().getTime() - started)))),
      ]);
      await transcriptStore.settled();
    },
  };
}
