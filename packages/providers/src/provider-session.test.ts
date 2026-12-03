import type { SessionEvent } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { ProviderError } from './errors.ts';
import {
  ProviderSession,
  type SessionInit,
  type TurnContext,
  type TurnInput,
  type TurnOutcome,
} from './provider-session.ts';
import { FakeProvider } from './testing/fake-provider.ts';

/** A provider that ignores the abort signal and never finishes disposing. */
class StuckSession extends ProviderSession {
  readonly terminated: number[] = [];
  failTerminate = false;

  protected override runTurn(): Promise<TurnOutcome> {
    return new Promise(() => undefined);
  }

  protected override terminateTurn(turnId: number): void {
    this.terminated.push(turnId);
    if (this.failTerminate) throw new Error('kill failed');
  }

  protected override dispose(): Promise<void> {
    return new Promise(() => undefined);
  }
}

/** Emits one text event and completes. */
class OneTextSession extends ProviderSession {
  protected override runTurn(_input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    context.emit({ type: 'text', text: 'hi' });
    return Promise.resolve({ reason: 'completed' });
  }
}

const stuckInit: SessionInit = {
  id: 'stuck-1',
  providerId: 'stuck',
  options: { cwd: '/tmp' },
  timeouts: { interruptMs: 30, disposeMs: 30 },
};

describe('ProviderSession', () => {
  it('turns a thrown provider error into one typed error event', async () => {
    const provider = new FakeProvider({
      script: () => [
        { type: 'text', text: 'partial' },
        { type: 'fail', error: new ProviderError('rate-limited', 'slow down') },
      ],
    });
    const session = await provider.startSession({ cwd: '/tmp' });
    const events: SessionEvent[] = [];
    session.onEvent((event) => events.push(event));
    const terminal = await session.send({ text: 'go' }).finished;
    expect(terminal).toMatchObject({ type: 'error', code: 'rate-limited', retryable: true });
    expect(events.map((event) => event.type)).toEqual(['started', 'text', 'error']);
    await session.close();
  });

  it('wraps an unknown error as a provider failure', async () => {
    const provider = new FakeProvider({
      script: () => {
        throw new TypeError('bad script');
      },
    });
    const session = await provider.startSession({ cwd: '/tmp' });
    const terminal = await session.send({ text: 'go' }).finished;
    expect(terminal).toMatchObject({
      type: 'error',
      code: 'provider-failure',
      message: 'bad script',
    });
    await session.close();
  });

  it('numbers turns from 1 and streams them through one iterator', async () => {
    const session = await new FakeProvider().startSession({ cwd: '/tmp' });
    const seen: number[] = [];
    const reader = (async () => {
      for await (const event of session.events()) {
        if (event.type === 'done') seen.push(event.turnId);
      }
    })();
    await session.send({ text: 'one' }).finished;
    await session.send({ text: 'two' }).finished;
    await session.close();
    await reader;
    expect(seen).toEqual([1, 2]);
  });

  it('refuses to start against a provider that is not signed in', async () => {
    const provider = new FakeProvider({ detection: { auth: 'logged-out' } });
    await expect(provider.startSession({ cwd: '/tmp' })).rejects.toMatchObject({
      code: 'not-authenticated',
    });
  });

  it('refuses to start against a provider that is not installed', async () => {
    const provider = new FakeProvider({ detection: { installed: false } });
    await expect(provider.startSession({ cwd: '/tmp' })).rejects.toMatchObject({
      code: 'not-installed',
    });
  });

  it('force-stops a turn that ignores the abort past the timeout with a typed error', async () => {
    const session = new StuckSession(stuckInit);
    const events: SessionEvent[] = [];
    session.onEvent((event) => events.push(event));
    const turn = session.send({ text: 'go' });
    await session.interrupt();
    await expect(turn.finished).resolves.toMatchObject({
      type: 'error',
      code: 'interrupt-timeout',
      retryable: false,
    });
    expect(session.terminated).toEqual([1]);
    expect(session.state).toBe('idle');
    expect(events.map((event) => event.type)).toEqual(['started', 'error']);
  });

  it('still ends the turn when the forced stop throws', async () => {
    const session = new StuckSession({ ...stuckInit, id: 'stuck-throws' });
    session.failTerminate = true;
    const turn = session.send({ text: 'go' });
    await session.interrupt();
    await expect(turn.finished).resolves.toMatchObject({ code: 'interrupt-timeout' });
    expect(session.state).toBe('idle');
    expect(session.send({ text: 'again' }).turnId).toBe(2);
    await session.close();
  });

  it('closes even when the provider never finishes disposing', async () => {
    const session = new StuckSession(stuckInit);
    session.send({ text: 'go' });
    const seen: string[] = [];
    const ended = (async () => {
      for await (const event of session.events()) seen.push(event.type);
    })();
    await session.close();
    await ended;
    expect(seen).toEqual(['error']);
    expect(session.state).toBe('closed');
  });

  it('is already running when listeners see the started event', async () => {
    const session = await new FakeProvider().startSession({ cwd: '/tmp' });
    const states: string[] = [];
    session.onEvent((event) => {
      if (event.type === 'started') states.push(session.state);
    });
    await session.send({ text: 'go' }).finished;
    expect(states).toEqual(['running']);
    await session.close();
  });

  it('keeps the turn consistent when a listener throws', async () => {
    const reported: unknown[] = [];
    const started = new OneTextSession({
      id: 'listener-1',
      providerId: 'fake',
      options: { cwd: '/tmp' },
      onListenerError: (error) => reported.push(error),
    });
    const seen: string[] = [];
    started.onEvent(() => {
      throw new Error('listener bug');
    });
    started.onEvent((event) => seen.push(event.type));
    const terminal = await started.send({ text: 'go' }).finished;
    expect(terminal.type).toBe('done');
    expect(started.state).toBe('idle');
    expect(seen.at(0)).toBe('started');
    expect(seen.at(-1)).toBe('done');
    expect(reported.length).toBe(seen.length);
    await started.close();
  });
});
