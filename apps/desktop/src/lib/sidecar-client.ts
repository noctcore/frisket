import { type MethodName, type MethodParams, type MethodResult, METHODS } from '@frisket/contracts';
import { isTauri } from '@tauri-apps/api/core';

import { devBridgeTransport } from './dev-bridge-transport.ts';
import { tauriTransport } from './tauri-transport.ts';
import type { SidecarTransport } from './transport.ts';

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
}

export function defaultTransport(): SidecarTransport {
  return isTauri() ? tauriTransport : devBridgeTransport;
}
