import type { ProviderErrorCode } from '@frisket/contracts';

const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set([
  'timeout',
  'rate-limited',
  'session-busy',
]);

export interface ProviderErrorOptions {
  readonly providerId?: string;
  readonly retryable?: boolean;
  readonly cause?: unknown;
}

/**
 * The one error type that crosses the provider boundary. Each provider maps its own failures onto
 * a {@link ProviderErrorCode}, so the sidecar and the UI branch on the code, never on the message
 * or on which provider threw.
 */
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly providerId: string | undefined;
  readonly retryable: boolean;

  constructor(code: ProviderErrorCode, message: string, options: ProviderErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ProviderError';
    this.code = code;
    this.providerId = options.providerId;
    this.retryable = options.retryable ?? RETRYABLE.has(code);
  }
}

export function isProviderError(error: unknown): error is ProviderError {
  return error instanceof ProviderError;
}

/** Wrap anything thrown into a {@link ProviderError}, keeping an existing one as is. */
export function toProviderError(error: unknown, providerId?: string): ProviderError {
  if (error instanceof ProviderError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new ProviderError('provider-failure', message, {
    cause: error,
    ...(providerId === undefined ? {} : { providerId }),
  });
}
