import type { MethodName } from '@frisket/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarSignal } from '../../lib/transport.ts';
import { DevServerLeases } from './dev-server-leases.ts';

const STOPPED = {
  projectId: 'ledgerly',
  state: 'stopped',
  url: null,
  port: null,
  restarts: 0,
  packageManager: null,
  failure: null,
};

function fakeClient() {
  const calls: string[] = [];
  let listener: ((signal: SidecarSignal) => void) | null = null;
  const client = new SidecarClient({
    name: 'test',
    request: (method: MethodName) => {
      calls.push(method);
      return Promise.resolve({ status: STOPPED });
    },
    subscribe: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
  });
  const status = (payload: unknown) => {
    listener?.({ channel: 'status', payload });
  };
  return { client, calls, status };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('DevServerLeases', () => {
  it('starts on the first lease and stops one task after the last release', () => {
    const { client, calls } = fakeClient();
    const leases = new DevServerLeases(client);
    const first = leases.acquire('ledgerly', () => undefined);
    const second = leases.acquire('ledgerly', () => undefined);
    first();
    vi.runAllTimers();
    expect(calls).toEqual(['devserver.start']);
    second();
    second();
    expect(calls).toEqual(['devserver.start']);
    vi.runAllTimers();
    expect(calls).toEqual(['devserver.start', 'devserver.stop']);
  });

  it('keeps the server through a remount in the same tick', () => {
    const { client, calls } = fakeClient();
    const leases = new DevServerLeases(client);
    leases.acquire('ledgerly', () => undefined)();
    leases.acquire('ledgerly', () => undefined);
    vi.runAllTimers();
    expect(calls).toEqual(['devserver.start']);
  });

  it('starts held servers again when the sidecar comes back after a restart', () => {
    const { client, calls, status } = fakeClient();
    const leases = new DevServerLeases(client);
    leases.acquire('ledgerly', () => undefined);
    status({ state: 'ready', protocolVersion: 1, sidecarVersion: '0.0.0' });
    expect(calls).toEqual(['devserver.start']);
    status({ state: 'restarting', attempt: 1 });
    status({ state: 'ready', protocolVersion: 1, sidecarVersion: '0.0.0' });
    expect(calls).toEqual(['devserver.start', 'devserver.start']);
  });

  it('does not start again after a restart when the lease is given back during the stop', async () => {
    const { client, calls } = fakeClient();
    const leases = new DevServerLeases(client);
    const release = leases.acquire('ledgerly', () => undefined);
    const restarting = leases.restart('ledgerly');
    release();
    await restarting;
    vi.runAllTimers();
    expect(calls).toEqual(['devserver.start', 'devserver.stop', 'devserver.stop']);
  });

  it('starts again after a restart while the lease is held', async () => {
    const { client, calls } = fakeClient();
    const leases = new DevServerLeases(client);
    leases.acquire('ledgerly', () => undefined);
    await leases.restart('ledgerly');
    expect(calls).toEqual(['devserver.start', 'devserver.stop', 'devserver.start']);
  });
});
