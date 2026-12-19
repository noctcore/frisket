/**
 * Dev-only bridge so the UI can run in a plain browser (`pnpm dev:web`) against the real sidecar.
 * It spawns the sidecar with Bun and exposes two local endpoints: POST /__frisket/rpc relays a
 * request and returns its response, and GET /__frisket/events streams the sidecar's events and its
 * process status as server-sent events. Inside Tauri the Rust supervisor does this job instead;
 * the plugin only exists in the dev server (`apply: 'serve'`, `configureServer` only, no preview
 * hook) and never ships in a build. Both endpoints answer only the dev page itself, so another
 * site open in the same browser cannot drive or watch the sidecar through them.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

import type { Plugin } from 'vite';

const ENDPOINT = '/__frisket/rpc';
const EVENTS_ENDPOINT = '/__frisket/events';
const REQUEST_TIMEOUT_MS = 30_000;
const SIDECAR_ENTRY = fileURLToPath(new URL('../../sidecar/src/main.ts', import.meta.url));

interface Pending {
  resolve: (line: string) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** The id of a response or error line, or null for anything else (events, logs, bad lines). */
export function replyId(line: string): string | null {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null || !('id' in message)) return null;
  return typeof message.id === 'string' ? message.id : null;
}

/**
 * Methods only the shell may send, as in the contracts' `SHELL_ONLY_METHODS` (a test holds the two
 * equal; the Vite config does not load workspace sources). The bridge refuses them like the Tauri
 * relay does, so the browser dev page cannot mint grants either; it has no native pickers.
 */
export const BRIDGE_REFUSED_METHODS: readonly string[] = ['grants.issue'];

/** The error line for a shell-only method, or null when the bridge may relay it. */
export function shellOnlyReply(id: string, method: string): string | null {
  if (!BRIDGE_REFUSED_METHODS.includes(method)) return null;
  return JSON.stringify({
    v: 1,
    kind: 'error',
    id,
    error: { code: 'shell-only', message: `${method} can only be called by the desktop shell` },
  });
}

/** Names the dev page's origins to the sidecar, which passes them to each proof's dev server. */
export const STUDIO_ORIGIN_ENV = 'FRISKET_STUDIO_ORIGIN';

/** The origins the dev page is served from. */
export function allowedOrigins(port: number): ReadonlySet<string> {
  return new Set([`http://127.0.0.1:${String(port)}`, `http://localhost:${String(port)}`]);
}

/** Browsers send Origin on every POST; a missing or foreign one is refused. */
export function isAllowedOrigin(origin: string | undefined, allowed: ReadonlySet<string>): boolean {
  return origin !== undefined && allowed.has(origin);
}

/** The hosts the dev page is served from, so a rebound DNS name cannot pass as the dev page. */
export function allowedHosts(port: number): ReadonlySet<string> {
  return new Set([`127.0.0.1:${String(port)}`, `localhost:${String(port)}`]);
}

/**
 * Whether a GET for the event stream comes from the dev page. Browsers send no Origin on a
 * same-origin GET, so the page is recognised by its Host plus either an allowed Origin or
 * `Sec-Fetch-Site: same-origin`; a cross-site EventSource always carries its foreign Origin.
 */
export function isAllowedEventsRequest(headers: IncomingMessage['headers'], port: number): boolean {
  if (headers.host === undefined || !allowedHosts(port).has(headers.host)) return false;
  if (headers.origin !== undefined) return isAllowedOrigin(headers.origin, allowedOrigins(port));
  return headers['sec-fetch-site'] === 'same-origin';
}

/** The sidecar event an event line carries (the `event` of an event envelope), or null. */
export function eventOf(line: string): Record<string, unknown> | null {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null) return null;
  const { kind, event } = message as { kind?: unknown; event?: unknown };
  if (kind !== 'event' || typeof event !== 'object' || event === null) return null;
  return event as Record<string, unknown>;
}

/** The two named server-sent events: a sidecar event, or a sidecar process status. */
export type StreamEvent = 'sidecar-event' | 'sidecar-status';

/** The connected event streams; each is dropped when its browser tab disconnects. */
export class EventStreams {
  private readonly clients = new Set<ServerResponse>();

  get size(): number {
    return this.clients.size;
  }

  /** Answer a GET for the event stream: refuse anything but the dev page, else keep it open. */
  open(req: IncomingMessage, res: ServerResponse, port: number): void {
    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.end();
      return;
    }
    if (!isAllowedEventsRequest(req.headers, port)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader('content-type', 'text/event-stream');
    res.setHeader('cache-control', 'no-cache');
    res.setHeader('connection', 'keep-alive');
    res.write(': open\n\n');
    this.clients.add(res);
    req.on('close', () => {
      this.clients.delete(res);
    });
  }

  send(name: StreamEvent, payload: unknown): void {
    const frame = `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.clients) client.write(frame);
  }

  closeAll(): void {
    for (const client of this.clients) client.end();
    this.clients.clear();
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

export function sidecarBridge(): Plugin {
  let child: ChildProcessWithoutNullStreams | null = null;
  const pending = new Map<string, Pending>();
  let counter = 0;
  let buffered = '';
  const streams = new EventStreams();

  const relayEvent = (line: string): void => {
    const event = eventOf(line);
    if (event === null) return;
    streams.send('sidecar-event', event);
    if (event.type === 'sidecar.ready') {
      streams.send('sidecar-status', {
        state: 'ready',
        protocolVersion: event.protocolVersion,
        sidecarVersion: event.sidecarVersion,
      });
    }
  };

  const start = (port: number): ChildProcessWithoutNullStreams => {
    streams.send('sidecar-status', { state: 'starting' });
    // The proofs' dev servers let only this page frame them and talk to their overlay.
    const proc = spawn('bun', ['run', SIDECAR_ENTRY], {
      stdio: 'pipe',
      windowsHide: true,
      env: { ...process.env, [STUDIO_ORIGIN_ENV]: [...allowedOrigins(port)].join(' ') },
    });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      buffered += chunk;
      let newline = buffered.indexOf('\n');
      while (newline >= 0) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf('\n');
        const id = replyId(line);
        if (id === null) relayEvent(line);
        const waiter = id === null ? undefined : pending.get(id);
        if (waiter !== undefined && id !== null) {
          clearTimeout(waiter.timer);
          pending.delete(id);
          waiter.resolve(line);
        }
      }
    });
    proc.stderr.pipe(process.stderr);
    proc.on('exit', () => {
      child = null;
      // Its sessions died with it; the next request starts a fresh sidecar.
      streams.send('sidecar-status', { state: 'stopped' });
    });
    return proc;
  };

  const relay = async (req: IncomingMessage, res: ServerResponse, port: number): Promise<void> => {
    const { method, params } = JSON.parse(await readBody(req)) as {
      method: string;
      params: unknown;
    };
    counter += 1;
    const id = `dev-${String(counter)}`;
    const refused = shellOnlyReply(id, method);
    if (refused !== null) {
      res.setHeader('content-type', 'application/json');
      res.end(refused);
      return;
    }
    child ??= start(port);
    const line = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(
          JSON.stringify({
            v: 1,
            kind: 'error',
            id,
            error: { code: 'internal-error', message: 'sidecar timed out' },
          }),
        );
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, { resolve, timer });
      child?.stdin.write(`${JSON.stringify({ v: 1, kind: 'request', id, method, params })}\n`);
    });
    res.setHeader('content-type', 'application/json');
    res.end(line);
  };

  return {
    name: 'frisket-sidecar-bridge',
    apply: 'serve',
    configureServer(server) {
      const { port } = server.config.server;
      const allowed = allowedOrigins(port);
      server.middlewares.use(EVENTS_ENDPOINT, (req, res) => {
        streams.open(req, res, port);
      });
      server.middlewares.use(ENDPOINT, (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        if (!isAllowedOrigin(req.headers.origin, allowed)) {
          res.statusCode = 403;
          res.end();
          return;
        }
        relay(req, res, port).catch((error: unknown) => {
          res.statusCode = 500;
          res.end(String(error));
        });
      });
      server.httpServer?.on('close', () => {
        streams.closeAll();
        child?.kill();
      });
    },
  };
}
