import type { DevServerStatus } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { PROOF_SANDBOX, proofOrigin } from './proof-origin.ts';

const running = (url: string | null, port: number | null = 5173): DevServerStatus => ({
  projectId: 'ledgerly',
  state: 'running',
  url,
  port,
  restarts: 0,
  packageManager: 'pnpm',
  failure: null,
});

describe('proofOrigin', () => {
  it("loads the project's own loopback dev server", () => {
    expect(proofOrigin(running('http://127.0.0.1:5173/'))).toBe('http://127.0.0.1:5173/');
    expect(proofOrigin(running('http://127.0.0.1:5173'))).toBe('http://127.0.0.1:5173/');
  });

  it('refuses every other origin, and any server that is not running', () => {
    const refused: [string, DevServerStatus][] = [
      ['localhost', running('http://localhost:5173/')],
      ['all interfaces', running('http://0.0.0.0:5173/')],
      ['a LAN address', running('http://192.168.1.20:5173/')],
      ['IPv6 loopback', running('http://[::1]:5173/')],
      ['a remote site', running('https://example.com/')],
      ['https on loopback', running('https://127.0.0.1:5173/')],
      ['another port', running('http://127.0.0.1:5174/')],
      ['no port', running('http://127.0.0.1/', 80)],
      ['credentials', running('http://user:pass@127.0.0.1:5173/')],
      ['a path', running('http://127.0.0.1:5173/admin')],
      ['a query', running('http://127.0.0.1:5173/?x=1')],
      ['a fragment', running('http://127.0.0.1:5173/#x')],
      ['a javascript url', running('javascript:alert(1)')],
      ['a data url', running('data:text/html,hi')],
      ['not a url', running('127.0.0.1:5173')],
      ['no url', running(null)],
      ['no port reported', running('http://127.0.0.1:5173/', null)],
      ['starting', { ...running('http://127.0.0.1:5173/'), state: 'starting' }],
      ['failed', { ...running('http://127.0.0.1:5173/'), state: 'failed' }],
    ];
    const loaded = refused.filter(([, status]) => proofOrigin(status) !== null).map(([n]) => n);
    expect(loaded).toEqual([]);
  });

  it('sandboxes the frame with scripts and its own origin only', () => {
    expect(PROOF_SANDBOX.split(' ').sort()).toEqual(['allow-same-origin', 'allow-scripts']);
  });
});
