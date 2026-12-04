/**
 * Where the sidecar process is in its life, as the shell's supervisor reports it on
 * `sidecar://status` (`SidecarStatus` in src-tauri/src/sidecar/supervisor.rs). It is not a
 * sidecar message, so it is not in the contracts package.
 */
export type SidecarStatus =
  | { readonly state: 'starting' }
  | { readonly state: 'ready'; readonly protocolVersion: number; readonly sidecarVersion: string }
  | { readonly state: 'restarting'; readonly attempt: number }
  | { readonly state: 'stopped' }
  | { readonly state: 'failed'; readonly message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The status in `payload`, or null when it is not one the UI knows. */
export function parseSidecarStatus(payload: unknown): SidecarStatus | null {
  if (!isRecord(payload)) return null;
  switch (payload.state) {
    case 'starting':
    case 'stopped':
      return { state: payload.state };
    case 'ready':
      return typeof payload.protocolVersion === 'number' &&
        typeof payload.sidecarVersion === 'string'
        ? {
            state: 'ready',
            protocolVersion: payload.protocolVersion,
            sidecarVersion: payload.sidecarVersion,
          }
        : null;
    case 'restarting':
      return typeof payload.attempt === 'number'
        ? { state: 'restarting', attempt: payload.attempt }
        : null;
    case 'failed':
      return typeof payload.message === 'string'
        ? { state: 'failed', message: payload.message }
        : null;
    default:
      return null;
  }
}
