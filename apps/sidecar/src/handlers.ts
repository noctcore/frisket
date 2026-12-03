import {
  type MethodName,
  type MethodResult,
  METHODS,
  ProjectManifestSchema,
  type SessionEvent,
  type Settings,
  type SettingsPatch,
  type SettingsRecovery,
} from '@frisket/contracts';
import { type ProviderRegistry, type ProviderSession, ProviderError } from '@frisket/providers';
import type { z } from 'zod';

import type { OpenedProject, ProjectsHost } from './projects/projects-host.ts';

type ParsedParams<M extends MethodName> = z.output<(typeof METHODS)[M]['params']>;
type Handler<M extends MethodName> = (params: ParsedParams<M>) => Promise<MethodResult<M>>;
export type Handlers = { readonly [M in MethodName]: Handler<M> };

export interface SessionHost {
  readonly registry: ProviderRegistry;
  readonly sessions: Map<string, ProviderSession>;
  readonly onSessionEvent: (event: SessionEvent) => void;
}

function sessionOf(host: SessionHost, sessionId: string): ProviderSession {
  const session = host.sessions.get(sessionId);
  if (session === undefined) {
    throw new ProviderError('unknown-session', `no open session "${sessionId}"`);
  }
  return session;
}

/** The settings the handlers read and update; the sidecar's `SettingsStore` in production. */
export interface SettingsHost {
  current(): Settings;
  recovery(): SettingsRecovery | null;
  update(patch: SettingsPatch): Promise<Settings>;
}

/** A project as the wire carries it; parsing also holds core's manifest to the contract. */
const wireProject = ({ project, manifest }: OpenedProject) => ({
  project,
  manifest: ProjectManifestSchema.parse(manifest),
});

/** One handler per method in the contract. The mapped type fails to compile if one is missing. */
export function createHandlers(
  host: SessionHost,
  settings: SettingsHost,
  projects: ProjectsHost,
): Handlers {
  return {
    'providers.list': () => Promise.resolve({ providers: host.registry.summaries() }),

    'providers.detect': async ({ providerId, candidatePath }) => {
      if (providerId === undefined) {
        if (candidatePath !== undefined) {
          throw new ProviderError('invalid-input', 'candidatePath needs a providerId');
        }
        return { providers: await host.registry.detectAll() };
      }
      const provider = host.registry.get(providerId);
      return {
        providers: [await provider.detect(candidatePath === undefined ? {} : { candidatePath })],
      };
    },

    'providers.models': async ({ providerId }) => ({
      models: await host.registry.get(providerId).listModels(),
    }),

    'session.start': async ({ providerId, cwd, model, systemPrompt }) => {
      const session = await host.registry.get(providerId).startSession({
        cwd,
        ...(model === undefined ? {} : { model }),
        ...(systemPrompt === undefined ? {} : { systemPrompt }),
      });
      host.sessions.set(session.id, session);
      session.onEvent(host.onSessionEvent);
      return { sessionId: session.id };
    },

    'session.send': ({ sessionId, text }) =>
      Promise.resolve({ turnId: sessionOf(host, sessionId).send({ text }).turnId }),

    'session.interrupt': async ({ sessionId }) => {
      await sessionOf(host, sessionId).interrupt();
      return {};
    },

    'session.permission-reply': ({ sessionId, requestId, decision, reason }) => {
      sessionOf(host, sessionId).replyPermission(requestId, decision, reason);
      return Promise.resolve({});
    },

    'session.close': async ({ sessionId }) => {
      const session = sessionOf(host, sessionId);
      host.sessions.delete(sessionId);
      await session.close();
      return {};
    },

    'settings.get': () =>
      Promise.resolve({ settings: settings.current(), recovery: settings.recovery() }),

    'settings.update': async (patch) => {
      // A projects folder inside a project, or on a network share, is refused before it is saved.
      if (typeof patch.projectsFolder === 'string') {
        await projects.checkProjectsFolder(patch.projectsFolder);
      }
      return { settings: await settings.update(patch) };
    },

    'projects.create': async (params) => wireProject(await projects.create(params)),

    'projects.list': async () => ({ projects: await projects.list() }),

    'projects.open': async ({ projectId }) => wireProject(await projects.open(projectId)),

    'projects.rename': async ({ projectId, name }) =>
      wireProject(await projects.rename(projectId, name)),

    'projects.remove': async ({ projectId }) => {
      await projects.remove(projectId);
      return {};
    },
  };
}

/** Parse params with the method's schema and run its handler. */
export function dispatch<M extends MethodName>(
  handlers: Handlers,
  method: M,
  params: unknown,
): Promise<MethodResult<M>> {
  const parsed = METHODS[method].params.parse(params) as ParsedParams<M>;
  return handlers[method](parsed);
}
