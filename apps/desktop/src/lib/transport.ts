import type { MethodName } from '@frisket/contracts';

/** How the UI reaches the sidecar. The answer is the raw result, validated by the client. */
export interface SidecarTransport {
  readonly name: string;
  request(method: MethodName, params: unknown, signal?: AbortSignal): Promise<unknown>;
}

/** A failed request, carrying the wire error code when the sidecar sent one. */
export class SidecarRequestError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SidecarRequestError';
    this.code = code;
  }
}
