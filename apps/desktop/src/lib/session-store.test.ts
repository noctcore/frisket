import type { MethodName } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { RECORDED_SESSION, RECORDINGS } from './fixtures/session-recordings.ts';
import { SessionClient } from './session-client.ts';
import { SessionStore, sessionStoreFor } from './session-store.ts';
import { SidecarClient } from './sidecar-client.ts';
import { type SidecarSignal, SidecarRequestError, type SidecarTransport } from './transport.ts';

const START = { providerId: 'claude', cwd: '/Users/ada/ledgerly' };

/** A sidecar that answers the session methods and lets the test push signals. */
function fakeSidecar(answers: Partial<Record<MethodName, (params: unknown) => unknown>> = {}) {
  const calls: [MethodName, unknown][] = [];
  const listeners = new Set<(signal: SidecarSignal) => void>();
  let nextSession = 0;
  const defaults: Partial<Record<MethodName, (params: unknown) => unknown>> = {
    'session.start': () => {
      nextSession += 1;
      return { sessionId: nextSession === 1 ? RECORDED_SESSION : `session-${String(nextSession)}` };
    },
    'session.send': () => ({ turnId: 1 }),
    'session.interrupt': () => ({ ok: true }),
    'session.close': () => ({ ok: true }),
  };
  const transport: SidecarTransport = {
    name: 'fake',
    request: (method, params) => {
      calls.push([method, params]);
      const answer = answers[method] ?? defaults[method];
      if (answer === undefined) return Promise.reject(new Error(`unexpected ${method}`));
      try {
        return Promise.resolve(answer(params));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const push = (channel: SidecarSignal['channel'], payload: unknown): void => {
    for (const listener of listeners) listener({ channel, payload });
  };
  const store = new SessionStore(new SessionClient(new SidecarClient(transport)));
  return { store, calls, push, listeners, transport };
}

const pushEvents = (
  push: (channel: 'event', payload: unknown) => void,
  events: readonly unknown[],
) => {
  for (const event of events) push('event', { type: 'session.event', event });
};

describe('SessionStore conversation start', () => {
  it('joins a second start for the same place to the one in flight', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { store, calls } = fakeSidecar({
      'session.start': async () => {
        await gate;
        return { sessionId: RECORDED_SESSION };
      },
    });
    const begin = () => store.start(START);
    const first = store.startConversation('/a', begin);
    expect(store.getSnapshot().pendingStarts).toEqual({ '/a': true });
    const second = store.startConversation('/a', begin);
    release();
    expect(await Promise.all([first, second])).toEqual([RECORDED_SESSION, RECORDED_SESSION]);
    expect(calls.filter(([method]) => method === 'session.start')).toHaveLength(1);
    expect(store.getSnapshot().pendingStarts).toEqual({});
    expect(store.getSnapshot().conversations).toEqual({ '/a': RECORDED_SESSION });
  });

  it('keeps a failed start with its prompt per place until the next start', async () => {
    const { store } = fakeSidecar({
      'session.start': () => {
        throw new Error('no agent');
      },
    });
    await expect(
      store.startConversation('/a', () => store.start(START), 'Make it calmer'),
    ).rejects.toThrow('no agent');
    expect(store.getSnapshot().startFailures).toEqual({
      '/a': { message: 'no agent', prompt: 'Make it calmer' },
    });
    expect(store.takeStartPrompt('/b')).toBeNull();
    expect(store.takeStartPrompt('/a')).toBe('Make it calmer');
    expect(store.takeStartPrompt('/a')).toBeNull();
    expect(store.getSnapshot().startFailures['/a']?.message).toBe('no agent');
    await expect(store.startConversation('/a', () => store.start(START))).rejects.toThrow();
    store.clearStartFailure('/a');
    expect(store.getSnapshot().startFailures).toEqual({});
  });

  it('clears the pending start when begin throws before it returns a promise', async () => {
    const { store } = fakeSidecar();
    await expect(
      store.startConversation('/a', () => {
        throw new Error('broke at once');
      }),
    ).rejects.toThrow('broke at once');
    expect(store.getSnapshot().pendingStarts).toEqual({});
    expect(store.getSnapshot().startFailures['/a']?.message).toBe('broke at once');
  });

  it('clears the pending start when it fails, so the next prompt can try again', async () => {
    const { store } = fakeSidecar({
      'session.start': () => {
        throw new Error('no agent');
      },
    });
    await expect(store.startConversation('/a', () => store.start(START))).rejects.toThrow(
      'no agent',
    );
    expect(store.getSnapshot().pendingStarts).toEqual({});
  });
});

describe('SessionStore', () => {
  it('streams a pushed turn into the session and tells subscribers', async () => {
    const { store, push } = fakeSidecar();
    const id = await store.start(START);
    let renders = 0;
    store.subscribe(() => {
      renders += 1;
    });
    await store.send(id, 'Make the header calmer');
    pushEvents(push, RECORDINGS.completed);
    const view = store.getSnapshot().sessions[id];
    expect(view?.status).toBe('idle');
    expect(view?.turns[0]).toMatchObject({ prompt: 'Make the header calmer', status: 'completed' });
    expect(renders).toBeGreaterThan(RECORDINGS.completed.length);
  });

  it('drops pushed payloads that do not match the contract', async () => {
    const { store, push } = fakeSidecar();
    const id = await store.start(START);
    const before = store.getSnapshot();
    push('event', { type: 'session.event', event: { type: 'text', sessionId: id } });
    push('status', { state: 'exploded' });
    push('event', { type: 'sidecar.ready', protocolVersion: 1, sidecarVersion: '0.1.0' });
    expect(store.getSnapshot()).toBe(before);
  });

  it('closes a running session on a sidecar restart, so nothing keeps spinning, and resumes it', async () => {
    const { store, push, calls } = fakeSidecar();
    const id = await store.start({ ...START, model: 'opus' });
    await store.send(id, 'Make the header calmer');
    pushEvents(push, RECORDINGS.completed.slice(0, 3));
    expect(store.getSnapshot().sessions[id]?.status).toBe('running');

    push('status', { state: 'restarting', attempt: 1 });
    const lost = store.getSnapshot().sessions[id];
    expect(lost).toMatchObject({ status: 'closed', closedBy: 'sidecar-restart' });
    expect(lost?.turns.some((turn) => turn.status === 'running')).toBe(false);

    push('status', { state: 'ready', protocolVersion: 1, sidecarVersion: '0.1.0' });
    const next = await store.resume(id);
    expect(calls.filter(([method]) => method === 'session.start').at(-1)).toEqual([
      'session.start',
      { ...START, model: 'opus' },
    ]);
    expect(store.getSnapshot().sessions[next]).toMatchObject({ status: 'idle', resumedFrom: id });
    await expect(store.resume(id)).rejects.toThrow(/cannot be resumed/);
  });

  it('keeps the project but drops "new chat" when a session starts again after a restart', async () => {
    const { store, push, calls } = fakeSidecar();
    const id = await store.start({ ...START, projectId: 'p1', fresh: true });
    push('status', { state: 'restarting', attempt: 1 });
    await store.resume(id);
    expect(calls.filter(([method]) => method === 'session.start').at(-1)?.[1]).toEqual({
      ...START,
      projectId: 'p1',
    });
  });

  it("switches an open chat's mode, keeps it through a restart and forgets it on New chat", async () => {
    const { store, push, calls } = fakeSidecar({ 'session.setPermissionMode': () => ({}) });
    const id = await store.start({ ...START, permissionMode: 'ask-before-shell' });
    store.setConversation(START.cwd, id);
    await store.chooseMode(START.cwd, 'dont-ask');
    expect(calls.filter(([method]) => method === 'session.setPermissionMode')).toEqual([
      ['session.setPermissionMode', { sessionId: id, mode: 'dont-ask' }],
    ]);
    push('status', { state: 'restarting', attempt: 1 });
    await store.resume(id);
    expect(calls.filter(([method]) => method === 'session.start').at(-1)?.[1]).toEqual({
      ...START,
      permissionMode: 'dont-ask',
    });
    await store.chooseMode(START.cwd, null);
    expect(store.getSnapshot().modeChoices).toEqual({});
  });

  it('sends a mode chosen while the chat was starting once the session is there', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { store, calls } = fakeSidecar({
      'session.start': () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      'session.setPermissionMode': () => ({}),
    });
    const starting = store.startConversation(START.cwd, () =>
      store.start({ ...START, permissionMode: 'ask-before-shell' }),
    );
    await store.chooseMode(START.cwd, 'dont-ask');
    expect(calls.some(([method]) => method === 'session.setPermissionMode')).toBe(false);
    answer({ sessionId: 's-new' });
    const id = await starting;
    expect(calls.filter(([method]) => method === 'session.setPermissionMode')).toEqual([
      ['session.setPermissionMode', { sessionId: id, mode: 'dont-ask' }],
    ]);
    expect(store.getSnapshot().modeChoices).toEqual({ [START.cwd]: 'dont-ask' });
  });

  it('drops a mode chosen during the start when the new session refuses it', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { store } = fakeSidecar({
      'session.start': () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      'session.setPermissionMode': () => {
        throw new Error('no open session');
      },
    });
    const starting = store.startConversation(START.cwd, () => store.start(START));
    await store.chooseMode(START.cwd, 'dont-ask');
    answer({ sessionId: 's-new' });
    await starting;
    expect(store.getSnapshot().modeChoices).toEqual({});
  });

  it('keeps no mode choice when the open session refused the switch', async () => {
    const { store } = fakeSidecar({
      'session.setPermissionMode': () => {
        throw new Error('no open session');
      },
    });
    const id = await store.start(START);
    store.setConversation(START.cwd, id);
    await expect(store.chooseMode(START.cwd, 'dont-ask')).rejects.toThrow(/no open session/);
    expect(store.getSnapshot().modeChoices).toEqual({});
  });

  it("switches an open chat's model, keeps it through a restart and for the next chat", async () => {
    const { store, push, calls } = fakeSidecar({ 'session.setModel': () => ({}) });
    const id = await store.start({ ...START, model: 'sonnet' });
    store.setConversation(START.cwd, id);
    await store.chooseModel(START.cwd, 'opus');
    expect(calls.filter(([method]) => method === 'session.setModel')).toEqual([
      ['session.setModel', { sessionId: id, model: 'opus' }],
    ]);
    expect(store.getSnapshot().sessions[id]?.startParams.model).toBe('opus');
    expect(store.getSnapshot().modelChoices).toEqual({ [START.cwd]: 'opus' });
    push('status', { state: 'restarting', attempt: 1 });
    await store.resume(id);
    expect(calls.filter(([method]) => method === 'session.start').at(-1)?.[1]).toEqual({
      ...START,
      model: 'opus',
    });
  });

  describe('two quick model picks, sonnet then A then B', () => {
    type Outcome = 'accept' | 'refuse';
    /** Settles pick A and pick B in `order`; resolves with the model the chat ends on. */
    async function burst(first: Outcome, second: Outcome, order: 'A first' | 'B first') {
      const settle: ((outcome: Outcome) => void)[] = [];
      const { store } = fakeSidecar({
        'session.setModel': () =>
          new Promise((resolve, reject) => {
            settle.push((outcome) => {
              if (outcome === 'accept') resolve({});
              else reject(new Error('cannot change the model'));
            });
          }),
      });
      const id = await store.start({ ...START, model: 'sonnet' });
      store.setConversation(START.cwd, id);
      const picks = [store.chooseModel(START.cwd, 'haiku'), store.chooseModel(START.cwd, 'opus')];
      const results = picks.map((pick) =>
        pick.then(
          () => 'ok',
          () => 'refused',
        ),
      );
      // Both picks show at once: the last one is on screen while they are in flight.
      expect(store.getSnapshot().sessions[id]?.startParams.model).toBe('opus');
      expect(store.getSnapshot().modelChoices).toEqual({ [START.cwd]: 'opus' });
      const outcomes = { A: first, B: second };
      let settled = 0;
      let between: string | undefined;
      for (const name of order === 'A first' ? (['A', 'B'] as const) : (['B', 'A'] as const)) {
        settle[name === 'A' ? 0 : 1]?.(outcomes[name]);
        await Promise.resolve();
        // While the other pick is still in flight the screen keeps showing the last pick.
        if (settled === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          between = store.getSnapshot().sessions[id]?.startParams.model;
        }
        settled += 1;
      }
      expect(await Promise.all(results)).toEqual([
        first === 'accept' ? 'ok' : 'refused',
        second === 'accept' ? 'ok' : 'refused',
      ]);
      return {
        between,
        model: store.getSnapshot().sessions[id]?.startParams.model,
        choice: store.getSnapshot().modelChoices[START.cwd],
      };
    }

    it('ends on the confirmed model when both are refused, in either order', async () => {
      for (const order of ['A first', 'B first'] as const) {
        expect(await burst('refuse', 'refuse', order)).toEqual({
          between: 'opus',
          model: 'sonnet',
          choice: undefined,
        });
      }
    });

    it('ends on B when A is refused and B accepted, in either order', async () => {
      for (const order of ['A first', 'B first'] as const) {
        expect(await burst('refuse', 'accept', order)).toEqual({
          between: 'opus',
          model: 'opus',
          choice: 'opus',
        });
      }
    });

    it('ends on A when A is accepted and B refused, in either order', async () => {
      for (const order of ['A first', 'B first'] as const) {
        expect(await burst('accept', 'refuse', order)).toEqual({
          between: 'opus',
          model: 'haiku',
          choice: 'haiku',
        });
      }
    });
  });

  describe('a pick that skips a burst in flight', () => {
    /** Pick A is in flight; `leave` closes the session or starts a new chat; then pick B. */
    async function pickAfterLeaving(leave: 'close' | 'new chat', outcome: 'refuse' | 'accept') {
      let settle: (outcome: 'refuse' | 'accept') => void = () => undefined;
      const { store } = fakeSidecar({
        'session.setModel': () =>
          new Promise((resolve, reject) => {
            settle = (result) => {
              if (result === 'accept') resolve({});
              else reject(new Error('cannot change the model'));
            };
          }),
      });
      const id = await store.start({ ...START, model: 'sonnet' });
      store.setConversation(START.cwd, id);
      const inFlight = store.chooseModel(START.cwd, 'haiku').catch(() => undefined);
      if (leave === 'close') await store.close(id);
      else store.setConversation(START.cwd, null);
      await store.chooseModel(START.cwd, 'opus');
      settle(outcome);
      await inFlight;
      return {
        model: store.getSnapshot().sessions[id]?.startParams.model,
        choice: store.getSnapshot().modelChoices[START.cwd],
      };
    }

    it('keeps the newer pick when the earlier one is refused, after a close or New chat', async () => {
      expect(await pickAfterLeaving('close', 'refuse')).toEqual({ model: 'opus', choice: 'opus' });
      // After New chat the old session is left alone; only the place's choice counts.
      expect((await pickAfterLeaving('new chat', 'refuse')).choice).toBe('opus');
    });

    it('keeps the newer pick when the earlier one is accepted late', async () => {
      expect(await pickAfterLeaving('close', 'accept')).toEqual({ model: 'opus', choice: 'opus' });
      expect((await pickAfterLeaving('new chat', 'accept')).choice).toBe('opus');
    });

    it('does not touch a session the place has left', async () => {
      expect((await pickAfterLeaving('new chat', 'refuse')).model).toBe('haiku');
    });
  });

  it('keeps the old model when the open session refused the change', async () => {
    const { store } = fakeSidecar({
      'session.setModel': () => {
        throw new Error('cannot change the model');
      },
    });
    const id = await store.start({ ...START, model: 'sonnet' });
    store.setConversation(START.cwd, id);
    await expect(store.chooseModel(START.cwd, 'opus')).rejects.toThrow(/cannot change/);
    expect(store.getSnapshot().sessions[id]?.startParams.model).toBe('sonnet');
    expect(store.getSnapshot().modelChoices).toEqual({});
  });

  it('only records a model chosen for a closed session, for its resume', async () => {
    const { store, calls } = fakeSidecar({ 'session.setModel': () => ({}) });
    const id = await store.start({ ...START, model: 'sonnet' });
    store.setConversation(START.cwd, id);
    await store.close(id);
    await store.chooseModel(START.cwd, 'opus');
    expect(calls.some(([method]) => method === 'session.setModel')).toBe(false);
    expect(store.getSnapshot().sessions[id]?.startParams.model).toBe('opus');
  });

  it('sends a model chosen while the chat was starting once the session is there', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { store, calls } = fakeSidecar({
      'session.start': () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      'session.setModel': () => ({}),
    });
    const starting = store.startConversation(START.cwd, () =>
      store.start({ ...START, model: 'sonnet' }),
    );
    await store.chooseModel(START.cwd, 'opus');
    expect(calls.some(([method]) => method === 'session.setModel')).toBe(false);
    answer({ sessionId: 's-new' });
    const id = await starting;
    expect(calls.filter(([method]) => method === 'session.setModel')).toEqual([
      ['session.setModel', { sessionId: id, model: 'opus' }],
    ]);
    expect(store.getSnapshot().sessions[id]?.startParams.model).toBe('opus');
  });

  it('starts one session when resume is called twice in a row', async () => {
    const { store, push, calls } = fakeSidecar();
    const id = await store.start(START);
    push('status', { state: 'restarting', attempt: 1 });
    const [first, second] = await Promise.all([store.resume(id), store.resume(id)]);
    expect(first).toBe(second);
    expect(calls.filter(([method]) => method === 'session.start')).toHaveLength(2);
    expect(store.getSnapshot().order).toEqual([id, first]);
  });

  it('marks a session lost when the sidecar restarted while it was starting', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { store, push } = fakeSidecar({
      'session.start': () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    const starting = store.start(START);
    push('status', { state: 'restarting', attempt: 1 });
    push('status', { state: 'ready', protocolVersion: 1, sidecarVersion: '0.1.0' });
    answer({ sessionId: 'on-the-old-process' });
    const id = await starting;
    const view = store.getSnapshot().sessions[id];
    expect(view).toMatchObject({ status: 'closed', closedBy: 'sidecar-restart' });
  });

  it('refuses to resume a session that is still open', async () => {
    const { store } = fakeSidecar();
    const id = await store.start(START);
    await expect(store.resume(id)).rejects.toThrow(/cannot be resumed/);
    await expect(store.resume('nope')).rejects.toThrow(/cannot be resumed/);
  });

  it('shows a refused prompt on the session and rejects', async () => {
    const { store } = fakeSidecar({
      'session.send': () => {
        throw new SidecarRequestError('session-busy', 'a turn is already running');
      },
    });
    const id = await store.start(START);
    await expect(store.send(id, 'Again')).rejects.toThrow('a turn is already running');
    expect(store.getSnapshot().sessions[id]).toMatchObject({
      status: 'idle',
      sendError: 'a turn is already running',
    });
  });

  it('marks a session closed even when the sidecar no longer knew it', async () => {
    const { store } = fakeSidecar({
      'session.close': () => {
        throw new SidecarRequestError('unknown-session', 'no such session');
      },
    });
    const id = await store.start(START);
    await expect(store.close(id)).rejects.toThrow('no such session');
    expect(store.getSnapshot().sessions[id]).toMatchObject({ status: 'closed', closedBy: 'user' });
  });

  it('sends interrupt and close with the session id', async () => {
    const { store, calls } = fakeSidecar();
    const id = await store.start(START);
    await store.interrupt(id);
    await store.close(id);
    expect(calls.slice(1)).toEqual([
      ['session.interrupt', { sessionId: id }],
      ['session.close', { sessionId: id }],
    ]);
  });

  it('stops listening once disposed', async () => {
    const { store, listeners } = fakeSidecar();
    await store.start(START);
    expect(listeners.size).toBe(1);
    store.dispose();
    expect(listeners.size).toBe(0);
  });

  it('keeps one store per sidecar client', () => {
    const { transport } = fakeSidecar();
    const client = new SidecarClient(transport);
    expect(sessionStoreFor(client)).toBe(sessionStoreFor(client));
    expect(sessionStoreFor(new SidecarClient(transport))).not.toBe(sessionStoreFor(client));
  });

  it('starts nothing streaming on a transport without pushed signals', async () => {
    const { transport } = fakeSidecar();
    const requestOnly: SidecarTransport = {
      name: 'request-only',
      request: (method, params) => transport.request(method, params),
    };
    const store = new SessionStore(new SessionClient(new SidecarClient(requestOnly)));
    const id = await store.start(START);
    expect(store.getSnapshot().sessions[id]?.status).toBe('idle');
  });
});
