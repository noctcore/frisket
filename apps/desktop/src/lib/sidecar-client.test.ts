import { describe, expect, it } from 'vitest';

import { SidecarClient } from './sidecar-client.ts';
import type { SidecarTransport } from './transport.ts';

function transportReturning(result: unknown): SidecarTransport & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    name: 'test',
    calls,
    request: (method, params) => {
      calls.push([method, params]);
      return Promise.resolve(result);
    },
  };
}

describe('SidecarClient', () => {
  it('sends validated params and returns the parsed result', async () => {
    const transport = transportReturning({
      providers: [
        {
          providerId: 'claude',
          displayName: 'Claude',
          installed: false,
          auth: 'unknown',
          problems: [],
        },
      ],
    });
    const result = await new SidecarClient(transport).request('providers.detect', {});
    expect(transport.calls).toEqual([['providers.detect', {}]]);
    expect(result.providers[0]?.providerId).toBe('claude');
  });

  it('rejects a result that does not match the contract', async () => {
    const client = new SidecarClient(transportReturning({ providers: [{ nope: true }] }));
    await expect(client.request('providers.detect', {})).rejects.toThrow(/expected/i);
  });
});
