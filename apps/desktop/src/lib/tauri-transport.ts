import { invoke } from '@tauri-apps/api/core';

import { SidecarRequestError, type SidecarTransport } from './transport.ts';

interface CommandError {
  code: string;
  message: string;
}

function isCommandError(value: unknown): value is CommandError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}

/** Inside the desktop app: the Rust supervisor relays the request to the sidecar. */
export const tauriTransport: SidecarTransport = {
  name: 'tauri',
  async request(method, params) {
    try {
      return await invoke<unknown>('sidecar_request', { method, params });
    } catch (error) {
      if (isCommandError(error)) throw new SidecarRequestError(error.code, error.message);
      throw new SidecarRequestError('internal-error', String(error));
    }
  },
};
