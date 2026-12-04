import { afterEach, describe, expect, it, vi } from 'vitest';

import { devBridgeTransport } from './dev-bridge-transport.ts';
import type { SidecarSignal } from './transport.ts';

class FakeEventSource {
  static last: FakeEventSource | null = null;
  readonly url: string;
  readonly handlers = new Map<string, (message: { data: string }) => void>();
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.last = this;
  }

  addEventListener(name: string, handler: (message: { data: string }) => void): void {
    this.handlers.set(name, handler);
  }

  close(): void {
    this.closed = true;
  }
}

describe('devBridgeTransport.subscribe', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('relays the bridge stream as event and status signals and closes it on unsubscribe', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const seen: SidecarSignal[] = [];
    const unsubscribe = devBridgeTransport.subscribe?.((signal) => seen.push(signal));
    const source = FakeEventSource.last;
    expect(source?.url).toBe('/__frisket/events');
    source?.handlers.get('sidecar-event')?.({ data: '{"type":"sidecar.ready"}' });
    source?.handlers.get('sidecar-status')?.({ data: '{"state":"stopped"}' });
    source?.handlers.get('sidecar-status')?.({ data: 'not json' });
    expect(seen).toEqual([
      { channel: 'event', payload: { type: 'sidecar.ready' } },
      { channel: 'status', payload: { state: 'stopped' } },
    ]);
    unsubscribe?.();
    expect(source?.closed).toBe(true);
  });
});
