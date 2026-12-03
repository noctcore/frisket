import { ErrorEnvelopeSchema, ResponseEnvelopeSchema } from '@frisket/contracts';

import { SidecarRequestError, type SidecarTransport } from './transport.ts';

const BRIDGE_TIMEOUT_MS = 35_000;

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
};
