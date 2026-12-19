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

/** Bind errors that mean the address family is missing on this machine, not that the port is taken. */
const NO_FAMILY = new Set(['EAFNOSUPPORT', 'EADDRNOTAVAIL']);

function canBind(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', (error: NodeJS.ErrnoException) => {
      resolve(host !== LOOPBACK_HOST && NO_FAMILY.has(error.code ?? ''));
    });
    server.listen({ host, port, exclusive: true, ipv6Only: host === '::' }, () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

/**
 * True when the port can be bound right now on the loopback address and on every interface
 * (IPv4 and IPv6), so no other program listens on it anywhere on this machine.
 */
export async function isPortFree(port: number): Promise<boolean> {
  for (const host of [LOOPBACK_HOST, '0.0.0.0', '::']) {
    if (!(await canBind(host, port))) return false;
  }
  return true;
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
