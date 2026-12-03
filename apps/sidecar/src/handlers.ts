import { type MethodName, type MethodResult, METHODS, type SessionEvent } from '@frisket/contracts';
import { type ProviderRegistry, type ProviderSession, ProviderError } from '@frisket/providers';
import type { z } from 'zod';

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

/** One handler per method in the contract. The mapped type fails to compile if one is missing. */
export function createHandlers(host: SessionHost): Handlers {
  return {
    'providers.list': () => Promise.resolve({ providers: host.registry.summaries() }),

    'providers.detect': async ({ providerId }) => ({
      providers:
        providerId === undefined
          ? await host.registry.detectAll()
          : [await host.registry.get(providerId).detect()],
    }),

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

    'session.close': async ({ sessionId }) => {
      const session = sessionOf(host, sessionId);
      host.sessions.delete(sessionId);
      await session.close();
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
