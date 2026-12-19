import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import { type SidecarSignal, SidecarRequestError, type SidecarTransport } from './transport.ts';

interface CommandError {
  code: string;
  message: string;
  projectCode?: unknown;
}

function isCommandError(value: unknown): value is CommandError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}

/** The shell's event names, from `SIDECAR_EVENT` and `SIDECAR_STATUS` in src-tauri/src/lib.rs. */
const CHANNELS = {
  event: 'sidecar://event',
  status: 'sidecar://status',
} as const satisfies Record<SidecarSignal['channel'], string>;

/** Inside the desktop app: the Rust supervisor relays the request to the sidecar. */
export const tauriTransport: SidecarTransport = {
  name: 'tauri',
  async request(method, params) {
    try {
      return await invoke<unknown>('sidecar_request', { method, params });
    } catch (error) {
      if (isCommandError(error)) {
        const projectCode = typeof error.projectCode === 'string' ? error.projectCode : null;
        throw new SidecarRequestError(error.code, error.message, projectCode);
      }
      throw new SidecarRequestError('internal-error', String(error));
    }
  },
  subscribe(listener) {
    const pending = (Object.keys(CHANNELS) as SidecarSignal['channel'][]).map((channel) =>
      listen<unknown>(CHANNELS[channel], ({ payload }) => {
        listener({ channel, payload });
      }).catch((error: unknown) => {
        console.warn('Could not listen to the sidecar:', error);
        return () => undefined;
      }),
    );
    return () => {
      for (const unlisten of pending) {
        void unlisten.then((stop) => {
          stop();
        });
      }
    };
  },
};
