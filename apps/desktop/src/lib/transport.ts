import type { MethodName } from '@frisket/contracts';

/**
 * Something the shell pushed without a request: a sidecar event (`event`) or a change in the
 * sidecar process's life (`status`). The payload is raw; the client validates it.
 */
export interface SidecarSignal {
  readonly channel: 'event' | 'status';
  readonly payload: unknown;
}

/** How the UI reaches the sidecar. The answer is the raw result, validated by the client. */
export interface SidecarTransport {
  readonly name: string;
  request(method: MethodName, params: unknown, signal?: AbortSignal): Promise<unknown>;
  /**
   * Listen for pushed signals; returns the unsubscribe. Absent when the transport cannot carry
   * them (the dev bridge relays requests only), so sessions there never stream.
   */
  subscribe?(listener: (signal: SidecarSignal) => void): () => void;
}

/**
 * A failed request, carrying the wire error code when the sidecar sent one, and for a
 * `project-error` the project code that says which (such as `proposal-conflict`).
 */
export class SidecarRequestError extends Error {
  readonly code: string;
  readonly projectCode: string | null;

  constructor(code: string, message: string, projectCode: string | null = null) {
    super(message);
    this.name = 'SidecarRequestError';
    this.code = code;
    this.projectCode = projectCode;
  }
}
