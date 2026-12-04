// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SidecarClient } from './sidecar-client.ts';
import type { SidecarSignal, SidecarTransport } from './transport.ts';
import { useSessions } from './use-sessions.ts';

describe('useSessions', () => {
  it('re-renders with every pushed status and shares one store between components', () => {
    let push: (signal: SidecarSignal) => void = () => undefined;
    const transport: SidecarTransport = {
      name: 'fake',
      request: () => Promise.reject(new Error('no requests here')),
      subscribe: (listener) => {
        push = listener;
        return () => undefined;
      },
    };
    const client = new SidecarClient(transport);
    const first = renderHook(() => useSessions(client));
    const second = renderHook(() => useSessions(client));
    expect(first.result.current.state.sidecar).toBeNull();
    act(() => {
      push({ channel: 'status', payload: { state: 'restarting', attempt: 1 } });
    });
    expect(first.result.current.state.sidecar).toEqual({ state: 'restarting', attempt: 1 });
    expect(second.result.current.store).toBe(first.result.current.store);
  });
});
