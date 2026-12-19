import {
  ModelDescriptorSchema,
  ProviderCapabilitiesSchema,
  ProviderDetectionSchema,
  ProviderIdSchema,
  type SessionEvent,
  type SessionEventOf,
  SessionEventSchema,
} from '@frisket/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentProvider } from '../agent-provider.ts';
import type { ProviderSession } from '../provider-session.ts';

export interface ConformanceTarget {
  readonly createProvider: () => AgentProvider;
  /** A prompt that finishes in one short turn. */
  readonly prompt: string;
  /** A prompt that keeps the provider busy long enough to interrupt it. */
  readonly longPrompt: string;
  readonly cwd: string;
  /** Per-test timeout. Real CLIs need tens of seconds. */
  readonly timeoutMs?: number;
  /**
   * The same provider in a mode whose turns ignore the abort signal, such as a fake CLI or a
   * query wrapper that drops the abort. Every provider must still end such a turn with one
   * `interrupt-timeout` error and close cleanly.
   */
  readonly abortIgnoring: {
    readonly createProvider: () => AgentProvider;
    /** Upper bound for `close()` after the forced stop (the provider's dispose bound). */
    readonly closeWithinMs: number;
    /**
     * True while any work of the stuck turn is still running (its CLI child alive, its loop
     * stepping). Checked once the forced stop has reported, so a provider whose stop hook does
     * not really stop the work fails the suite.
     */
    readonly workRunning: () => boolean;
  };
  /** Required when the provider's `permissions` capability is true. */
  readonly permissions?: {
    /** Builds the provider for the permission cases; defaults to `createProvider`. */
    readonly createProvider?: () => AgentProvider;
    /** A prompt whose turn uses at least one tool that needs approval. */
    readonly prompt: string;
    /**
     * The provider with a short permission timeout, for the unanswered-request case. Without it
     * that case is skipped (the default timeout is two minutes).
     */
    readonly createShortTimeoutProvider?: () => AgentProvider;
  };
}

/** Resolves with the session's next permission request. */
function nextPermissionRequest(
  session: ProviderSession,
): Promise<SessionEventOf<'permission-request'>> {
  return new Promise((resolve) => {
    const off = session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      off();
      resolve(event);
    });
  });
}

function captureError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return null;
}

function collect(session: ProviderSession): SessionEvent[] {
  const events: SessionEvent[] = [];
  session.onEvent((event) => events.push(event));
  return events;
}

/**
 * The behaviour every provider must show, as a reusable vitest suite. Call it from a provider's
 * own test file with a factory; a new provider is not done until this suite passes against it.
 */
export function describeProviderConformance(name: string, target: ConformanceTarget): void {
  const timeout = target.timeoutMs ?? 5_000;

  describe(`${name} provider conformance`, () => {
    const open: ProviderSession[] = [];
    const start = async (): Promise<ProviderSession> => {
      const session = await target.createProvider().startSession({ cwd: target.cwd });
      open.push(session);
      return session;
    };

    afterEach(async () => {
      await Promise.all(open.splice(0).map((session) => session.close()));
    });

    it('has a valid id that matches its summary and capabilities', () => {
      const provider = target.createProvider();
      expect(ProviderIdSchema.safeParse(provider.id).success).toBe(true);
      expect(provider.displayName.length).toBeGreaterThan(0);
      expect(provider.summary().providerId).toBe(provider.id);
      expect(ProviderCapabilitiesSchema.parse(provider.capabilities())).toEqual(
        provider.capabilities(),
      );
    });

    it(
      'detects with a schema-valid result for its own id',
      async () => {
        const provider = target.createProvider();
        const detection = ProviderDetectionSchema.parse(await provider.detect());
        expect(detection.providerId).toBe(provider.id);
      },
      timeout,
    );

    it('lists schema-valid models with at most one default', async () => {
      const models = ModelDescriptorSchema.array().parse(
        await target.createProvider().listModels(),
      );
      expect(models.filter((model) => model.isDefault).length).toBeLessThanOrEqual(1);
    });

    it(
      'runs a turn that opens with started and closes with exactly one terminal event',
      async () => {
        const session = await start();
        expect(session.state).toBe('idle');
        const events = collect(session);
        const handle = session.send({ text: target.prompt });
        expect(session.state).toBe('running');
        const terminal = await handle.finished;
        expect(terminal).toMatchObject({ type: 'done', reason: 'completed' });
        expect(session.state).toBe('idle');
        for (const event of events) SessionEventSchema.parse(event);
        expect(events[0]?.type).toBe('started');
        expect(events.at(-1)).toEqual(terminal);
        const terminals = events.filter((event) => event.type === 'done' || event.type === 'error');
        expect(terminals).toHaveLength(1);
        expect(events.every((event) => event.sessionId === session.id)).toBe(true);
        expect(events.every((event) => event.turnId === handle.turnId)).toBe(true);
      },
      timeout,
    );

    it(
      'refuses a second turn while one is running',
      async () => {
        const session = await start();
        const handle = session.send({ text: target.longPrompt });
        expect(captureError(() => session.send({ text: target.prompt }))).toMatchObject({
          code: 'session-busy',
        });
        await session.interrupt();
        await handle.finished;
      },
      timeout,
    );

    it('refuses an empty turn', async () => {
      const session = await start();
      expect(captureError(() => session.send({ text: '   ' }))).toMatchObject({
        code: 'invalid-input',
      });
    });

    it(
      'interrupts a running turn and ends it as interrupted',
      async () => {
        const session = await start();
        const handle = session.send({ text: target.longPrompt });
        await session.interrupt();
        expect(await handle.finished).toMatchObject({ type: 'done', reason: 'interrupted' });
        expect(session.state).toBe('idle');
      },
      timeout,
    );

    it(
      'force-stops a turn that ignores the abort with one interrupt-timeout error',
      async () => {
        const session = await target.abortIgnoring.createProvider().startSession({
          cwd: target.cwd,
        });
        open.push(session);
        const events = collect(session);
        // Sampled inside the terminal event, the first moment anyone can react to the end.
        let runningAtTerminal: boolean | null = null;
        session.onEvent((event) => {
          if (event.type === 'done' || event.type === 'error') {
            runningAtTerminal = target.abortIgnoring.workRunning();
          }
        });
        const handle = session.send({ text: target.longPrompt });
        await session.interrupt();
        const terminal = await handle.finished;
        expect(terminal).toMatchObject({ type: 'error', code: 'interrupt-timeout' });
        expect(runningAtTerminal).toBe(false);
        expect(session.state).toBe('idle');
        // Idle means the old work is gone: a new turn must never overlap a survivor.
        expect(target.abortIgnoring.workRunning()).toBe(false);
        for (const event of events) SessionEventSchema.parse(event);
        const terminals = events.filter((event) => event.type === 'done' || event.type === 'error');
        expect(terminals).toEqual([terminal]);
        expect(events.at(-1)).toEqual(terminal);
        const closeStarted = performance.now();
        await session.close();
        expect(performance.now() - closeStarted).toBeLessThan(target.abortIgnoring.closeWithinMs);
        expect(session.state).toBe('closed');
        expect(events.filter((event) => event.type === 'done' || event.type === 'error')).toEqual([
          terminal,
        ]);
      },
      timeout,
    );

    const asksPermission = target.createProvider().capabilities().permissions;
    const permissions = target.permissions;
    const startFor = async (create: () => AgentProvider): Promise<ProviderSession> => {
      const session = await create().startSession({ cwd: target.cwd });
      open.push(session);
      return session;
    };

    it.runIf(asksPermission)('configures the permission cases it claims to support', () => {
      expect(permissions?.prompt.trim().length ?? 0).toBeGreaterThan(0);
    });

    it.runIf(asksPermission && permissions !== undefined)(
      'asks before a tool that needs approval and goes on when allowed',
      async () => {
        if (permissions === undefined) return;
        const session = await startFor(permissions.createProvider ?? target.createProvider);
        const events = collect(session);
        session.onEvent((event) => {
          if (event.type === 'permission-request') {
            session.replyPermission(event.requestId, 'allow-once');
          }
        });
        const terminal = await session.send({ text: permissions.prompt }).finished;
        expect(terminal).toMatchObject({ type: 'done', reason: 'completed' });
        for (const event of events) SessionEventSchema.parse(event);
        const requests = events.filter((event) => event.type === 'permission-request');
        expect(requests.length).toBeGreaterThan(0);
        expect(requests.every((event) => event.projectPath === target.cwd)).toBe(true);
        expect(new Set(requests.map((event) => event.requestId)).size).toBe(requests.length);
      },
      timeout,
    );

    it.runIf(asksPermission && permissions !== undefined)(
      'denies a pending request when the turn is interrupted',
      async () => {
        if (permissions === undefined) return;
        const session = await startFor(permissions.createProvider ?? target.createProvider);
        const asked = nextPermissionRequest(session);
        const handle = session.send({ text: permissions.prompt });
        const request = await asked;
        await session.interrupt();
        expect(await handle.finished).toMatchObject({ type: 'done', reason: 'interrupted' });
        expect(
          captureError(() => {
            session.replyPermission(request.requestId, 'allow-once');
          }),
        ).toMatchObject({
          code: 'invalid-input',
        });
      },
      timeout,
    );

    it.runIf(asksPermission && permissions?.createShortTimeoutProvider !== undefined)(
      'denies an unanswered request after the timeout and ends with a typed error',
      async () => {
        const create = permissions?.createShortTimeoutProvider;
        if (create === undefined) return;
        const session = await startFor(create);
        const events = collect(session);
        const terminal = await session.send({ text: permissions?.prompt ?? '' }).finished;
        expect(terminal).toMatchObject({ type: 'error', code: 'permission-timeout' });
        expect(events.filter((event) => event.type === 'done' || event.type === 'error')).toEqual([
          terminal,
        ]);
        expect(session.state).toBe('idle');
      },
      timeout,
    );

    it(
      'closes: refuses new turns and ends the event stream',
      async () => {
        const session = await start();
        const iterator = session.events()[Symbol.asyncIterator]();
        const pending = iterator.next();
        await session.close();
        expect(session.state).toBe('closed');
        expect(await pending).toEqual({ done: true, value: undefined });
        expect(captureError(() => session.send({ text: target.prompt }))).toMatchObject({
          code: 'session-closed',
        });
      },
      timeout,
    );
  });
}
