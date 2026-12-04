import { ErrorEnvelopeSchema, ResponseEnvelopeSchema } from '@frisket/contracts';

import { type SidecarSignal, SidecarRequestError, type SidecarTransport } from './transport.ts';

const BRIDGE_TIMEOUT_MS = 35_000;

/** The bridge's named server-sent events, from vite-plugins/sidecar-bridge.ts. */
const STREAM_EVENTS = {
  event: 'sidecar-event',
  status: 'sidecar-status',
} as const satisfies Record<SidecarSignal['channel'], string>;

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
      throw new SidecarRequestError(error.data.error.code, error.data.error.message);
    }
    return ResponseEnvelopeSchema.parse(body).result;
  },
  subscribe(listener) {
    const source = new EventSource('/__frisket/events');
    for (const channel of Object.keys(STREAM_EVENTS) as SidecarSignal['channel'][]) {
      source.addEventListener(STREAM_EVENTS[channel], (message: MessageEvent<string>) => {
        let payload: unknown;
        try {
          payload = JSON.parse(message.data);
        } catch {
          return;
        }
        listener({ channel, payload });
      });
    }
    return () => {
      source.close();
    };
  },
};
