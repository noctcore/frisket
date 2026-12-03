import type { SessionEvent } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { ProviderError } from './errors.ts';
import { ProviderSession, type SessionInit, type TurnOutcome } from './provider-session.ts';
import { FakeProvider } from './testing/fake-provider.ts';

/** A provider that ignores the abort signal and never finishes disposing. */
class StuckSession extends ProviderSession {
  protected override runTurn(): Promise<TurnOutcome> {
    return new Promise(() => undefined);
  }

  protected override dispose(): Promise<void> {
    return new Promise(() => undefined);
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

  it('ends a turn as interrupted when the provider ignores the abort past the timeout', async () => {
    const session = new StuckSession(stuckInit);
    const events: SessionEvent[] = [];
    session.onEvent((event) => events.push(event));
    const turn = session.send({ text: 'go' });
    await session.interrupt();
    await expect(turn.finished).resolves.toMatchObject({ type: 'done', reason: 'interrupted' });
    expect(session.state).toBe('idle');
    expect(events.map((event) => event.type)).toEqual(['started', 'done']);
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
    expect(seen).toEqual(['done']);
    expect(session.state).toBe('closed');
  });
});
