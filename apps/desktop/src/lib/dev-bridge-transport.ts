import { ErrorEnvelopeSchema, ResponseEnvelopeSchema } from '@frisket/contracts';

import { type SidecarSignal, SidecarRequestError, type SidecarTransport } from './transport.ts';

const BRIDGE_TIMEOUT_MS = 35_000;

/** The bridge's named server-sent events, from vite-plugins/sidecar-bridge.ts. */
const STREAM_EVENTS = {
  event: 'sidecar-event',
  status: 'sidecar-status',
} as const satisfies Record<SidecarSignal['channel'], string>;

const listeners = new Set<(signal: SidecarSignal) => void>();
let stream: EventSource | null = null;

/**
 * One event stream for every subscriber. A browser keeps at most six HTTP/1.1 connections to one
 * origin, so a stream per subscriber (the sessions, each dev server view, the lease book) would
 * use them all up and leave the requests waiting forever.
 */
function openStream(): EventSource {
  const source = new EventSource('/__frisket/events');
  for (const channel of Object.keys(STREAM_EVENTS) as SidecarSignal['channel'][]) {
    source.addEventListener(STREAM_EVENTS[channel], (message: MessageEvent<string>) => {
      let payload: unknown;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      for (const listener of [...listeners]) listener({ channel, payload });
    });
  }
  return source;
}

/** In a plain browser during `pnpm dev:web`: the Vite dev server relays to a sidecar it spawned. */
export const devBridgeTransport: SidecarTransport = {
  name: 'dev-bridge',
  async request(method, params, signal) {
    const timeout = AbortSignal.timeout(BRIDGE_TIMEOUT_MS);
    const response = await fetch('/__frisket/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method, params }),
      signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
    });
    const body: unknown = await response.json();
    const error = ErrorEnvelopeSchema.safeParse(body);
    if (error.success) {
      const { code, message, projectCode } = error.data.error;
      throw new SidecarRequestError(code, message, projectCode ?? null);
    }
    return ResponseEnvelopeSchema.parse(body).result;
  },
  subscribe(listener) {
    listeners.add(listener);
    stream ??= openStream();
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      stream?.close();
      stream = null;
    };
  },
};
