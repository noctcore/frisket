import { connect, createServer } from 'node:net';
import { networkInterfaces } from 'node:os';

/** The only address a dev server listens on. Never all interfaces. */
export const LOOPBACK_HOST = '127.0.0.1';

/**
 * Ask the system for a free port by binding port 0 on the loopback address, then release it.
 * Another process can still take the port before the dev server binds it; the supervisor
 * starts the server with `--strictPort` and picks again when that happens.
 */
export async function pickFreePort(): Promise<number> {
  for (let attempt = 0; attempt < PICK_ATTEMPTS; attempt++) {
    const port = await systemPort();
    // A port free on loopback can still be held on every interface by another program (macOS
    // lets both binds coexist); the exposure check would then reach that program.
    if (await isPortFree(port)) return port;
  }
  throw new Error('every port the system offered is held on another interface');
}

const PICK_ATTEMPTS = 10;

function systemPort(): Promise<number> {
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

/** How long a probe of another address may wait; a refused connection answers at once. */
const PROBE_TIMEOUT_MS = 250;

function canBindLoopback(port: number): Promise<boolean> {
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

/**
 * True when the port binds on the loopback address right now and no other program answers on
 * it at any of the machine's network addresses. The sidecar only ever listens on 127.0.0.1: a
 * listen on another host would make the system firewall ask the person for network access the
 * app never needs, so other programs are found by connecting, all addresses at once.
 */
export async function isPortFree(
  port: number,
  addresses: () => string[] = exposedAddresses,
): Promise<boolean> {
  if (!(await canBindLoopback(port))) return false;
  const answers = await Promise.all(
    addresses().map((address) => reachableAt(address, port, PROBE_TIMEOUT_MS)),
  );
  return !answers.includes(true);
}

/**
 * This machine's addresses other than loopback, from every network interface. IPv6 link-local
 * addresses are left out: reaching one needs a zone id, and a server bound to all interfaces
 * also answers on the routable ones.
 */
export function exposedAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((info) => !info.internal && !info.address.toLowerCase().startsWith('fe80:'))
    .map((info) => info.address);
}

/** True when a TCP connection to `address:port` is accepted within the timeout. */
export function reachableAt(address: string, port: number, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: address, port, timeout: timeoutMs });
    const done = (reachable: boolean): void => {
      socket.destroy();
      resolve(reachable);
    };
    socket.once('connect', () => {
      done(true);
    });
    socket.once('timeout', () => {
      done(false);
    });
    socket.once('error', () => {
      done(false);
    });
  });
}
