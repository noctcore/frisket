import {
  type MethodName,
  type MethodParams,
  type MethodResult,
  METHODS,
  type SidecarEvent,
  SidecarEventSchema,
} from '@frisket/contracts';
import { isTauri } from '@tauri-apps/api/core';

import { devBridgeTransport } from './dev-bridge-transport.ts';
import { type ShowcaseMode, showcaseMode } from './showcase/mode.ts';
import { parseSidecarStatus, type SidecarStatus } from './sidecar-status.ts';
import { tauriTransport } from './tauri-transport.ts';
import type { SidecarSignal, SidecarTransport } from './transport.ts';

/** A pushed signal after validation: a sidecar event or a sidecar process status. */
export type SidecarMessage =
  | { readonly kind: 'event'; readonly event: SidecarEvent }
  | { readonly kind: 'status'; readonly status: SidecarStatus };

function toMessage(signal: SidecarSignal): SidecarMessage | null {
  if (signal.channel === 'status') {
    const status = parseSidecarStatus(signal.payload);
    return status === null ? null : { kind: 'status', status };
  }
  const parsed = SidecarEventSchema.safeParse(signal.payload);
  return parsed.success ? { kind: 'event', event: parsed.data } : null;
}

/**
 * Typed access to the sidecar. Params and results are checked against the contract schemas on
 * the UI side too, so a drifted sidecar fails loudly here instead of rendering garbage.
 */
export class SidecarClient {
  readonly transport: SidecarTransport;

  constructor(transport: SidecarTransport) {
    this.transport = transport;
  }

  async request<M extends MethodName>(
    method: M,
    params: MethodParams<M>,
    signal?: AbortSignal,
  ): Promise<MethodResult<M>> {
    const spec = METHODS[method];
    const raw = await this.transport.request(method, spec.params.parse(params), signal);
    return spec.result.parse(raw) as MethodResult<M>;
  }

  /**
   * Listen for sidecar events and status changes; returns the unsubscribe. A payload that does
   * not match the contract is dropped, since there is no caller to reject. Does nothing on a
   * transport that cannot carry pushed signals.
   */
  subscribe(listener: (message: SidecarMessage) => void): () => void {
    if (this.transport.subscribe === undefined) return () => undefined;
    return this.transport.subscribe((signal) => {
      const message = toMessage(signal);
      if (message !== null) listener(message);
    });
  }
}

export function defaultTransport(): SidecarTransport {
  if (isTauri()) return tauriTransport;
  // The showcase fixture exists in the dev build only: `import.meta.env.DEV` is false in a
  // production build, so the branch and the fixture chunk are removed (a test checks the bundle).
  if (import.meta.env.DEV) {
    const mode = showcaseMode(window.location.search, window.sessionStorage);
    if (mode !== null) return lazyShowcaseTransport(mode);
  }
  return devBridgeTransport;
}

/** The showcase fixture, loaded on the first request so no fixture code is in the main chunk. */
function lazyShowcaseTransport(mode: ShowcaseMode): SidecarTransport {
  const loaded = import('./showcase/fixture-transport.ts').then((fixture) =>
    fixture.createFixtureTransport(mode),
  );
  return {
    name: 'showcase-fixture',
    request: async (method, params, signal) => (await loaded).request(method, params, signal),
  };
}
