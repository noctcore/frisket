/**
 * Dev-only bridge so the UI can run in a plain browser (`pnpm dev:web`) against the real sidecar.
 * It spawns the sidecar with Bun and exposes one local endpoint, POST /__frisket/rpc, that relays
 * a request and returns its response. Inside Tauri the Rust supervisor does this job instead; the
 * plugin only exists in `vite serve` and never ships in a build. The endpoint answers only the dev
 * page itself (checked by Origin), so another site open in the same browser cannot drive the
 * sidecar through it.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

import type { Plugin } from 'vite';

const ENDPOINT = '/__frisket/rpc';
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

/** The origins the dev page is served from. */
export function allowedOrigins(port: number): ReadonlySet<string> {
  return new Set([`http://127.0.0.1:${String(port)}`, `http://localhost:${String(port)}`]);
}

/** Browsers send Origin on every POST; a missing or foreign one is refused. */
export function isAllowedOrigin(origin: string | undefined, allowed: ReadonlySet<string>): boolean {
  return origin !== undefined && allowed.has(origin);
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

  const start = (): ChildProcessWithoutNullStreams => {
    const proc = spawn('bun', ['run', SIDECAR_ENTRY], { stdio: 'pipe', windowsHide: true });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      buffered += chunk;
      let newline = buffered.indexOf('\n');
      while (newline >= 0) {
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf('\n');
        const id = replyId(line);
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
    });
    return proc;
  };

  const relay = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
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
    child ??= start();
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
      const allowed = allowedOrigins(server.config.server.port);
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
        relay(req, res).catch((error: unknown) => {
          res.statusCode = 500;
          res.end(String(error));
        });
      });
      server.httpServer?.on('close', () => {
        child?.kill();
      });
    },
  };
}
