import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SidecarSignal } from './transport.ts';

const handlers = new Map<string, (event: { payload: unknown }) => void>();
const stopped: string[] = [];

vi.mock('@tauri-apps/api/event', () => ({
  listen: (name: string, handler: (event: { payload: unknown }) => void) => {
    handlers.set(name, handler);
    return Promise.resolve(() => {
      stopped.push(name);
    });
  },
}));

const { tauriTransport } = await import('./tauri-transport.ts');

describe('tauriTransport.subscribe', () => {
  beforeEach(() => {
    handlers.clear();
    stopped.length = 0;
  });

  it('relays the shell event and status channels and stops both on unsubscribe', async () => {
    const seen: SidecarSignal[] = [];
    const unsubscribe = tauriTransport.subscribe?.((signal) => seen.push(signal));
    expect([...handlers.keys()]).toEqual(['sidecar://event', 'sidecar://status']);
    handlers.get('sidecar://event')?.({ payload: { type: 'sidecar.ready' } });
    handlers.get('sidecar://status')?.({ payload: { state: 'stopped' } });
    expect(seen).toEqual([
      { channel: 'event', payload: { type: 'sidecar.ready' } },
      { channel: 'status', payload: { state: 'stopped' } },
    ]);
    unsubscribe?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(stopped.sort()).toEqual(['sidecar://event', 'sidecar://status']);
  });
});
