import type { SessionEvent } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { ProviderError } from './errors.ts';
import { FakeProvider } from './testing/fake-provider.ts';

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
});
