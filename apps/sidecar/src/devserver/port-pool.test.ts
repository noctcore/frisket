import { createServer } from 'node:net';

import { describe, expect, it } from 'vitest';

import { isPortFree, LOOPBACK_HOST, pickFreePort } from './free-port.ts';
import { createPortPool } from './port-pool.ts';

describe('port pool', () => {
  it('never hands a port reserved by one project to another', async () => {
    const picks = [4100, 4100, 4101];
    const pool = createPortPool(
      () => Promise.resolve(picks.shift() ?? 0),
      () => Promise.resolve(true),
    );
    expect(await pool.reserve('a', null)).toBe(4100);
    expect(await pool.reserve('b', null)).toBe(4101);
  });

  it('keeps a project on its port across restarts while the port is free', async () => {
    const pool = createPortPool(
      () => Promise.resolve(5000),
      () => Promise.resolve(true),
    );
    expect(await pool.reserve('a', 4200)).toBe(4200);
    expect(await pool.reserve('a', 4200)).toBe(4200);
    // Another project cannot take it by preferring it.
    expect(await pool.reserve('b', 4200)).toBe(5000);
  });

  it('frees a released port for others', async () => {
    const pool = createPortPool(
      () => Promise.resolve(4300),
      () => Promise.resolve(true),
    );
    expect(await pool.reserve('a', null)).toBe(4300);
    pool.release('a', 4300);
    expect(await pool.reserve('b', null)).toBe(4300);
  });
});

describe('free ports', () => {
  it('refuses a port another program holds on every interface', async () => {
    // A Vite started by hand with --host: macOS would still let 127.0.0.1 bind the same port.
    const wildcard = createServer((socket) => {
      socket.destroy();
    });
    await new Promise<void>((resolve) => {
      wildcard.listen({ host: '0.0.0.0', port: 0 }, resolve);
    });
    const port = (wildcard.address() as { port: number }).port;
    try {
      expect(await isPortFree(port)).toBe(false);
    } finally {
      await new Promise<void>((resolve) => {
        wildcard.close(() => {
          resolve();
        });
      });
    }
  });

  it('picks a port that is bindable on the loopback address', async () => {
    const port = await pickFreePort();
    expect(port).toBeGreaterThan(0);
    expect(await isPortFree(port)).toBe(true);
    const server = createServer();
    await new Promise<void>((resolve) => {
      server.listen({ host: LOOPBACK_HOST, port }, resolve);
    });
    expect(await isPortFree(port)).toBe(false);
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  });
});
