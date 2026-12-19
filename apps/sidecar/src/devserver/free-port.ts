import { createServer } from 'node:net';

/** The only address a dev server listens on. Never all interfaces. */
export const LOOPBACK_HOST = '127.0.0.1';

/**
 * Ask the system for a free port by binding port 0 on the loopback address, then release it.
 * Another process can still take the port before the dev server binds it; the supervisor
 * starts the server with `--strictPort` and picks again when that happens.
 */
export function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen({ host: LOOPBACK_HOST, port: 0, exclusive: true }, () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('the system returned no port'));
      });
    });
  });
}

/** True when the port can be bound on the loopback address right now. */
export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', () => {
      resolve(false);
    });
    server.listen({ host: LOOPBACK_HOST, port, exclusive: true }, () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}
