import type { ProviderDetection, ProviderId, ProviderSummary } from '@frisket/contracts';

import type { AgentProvider } from './agent-provider.ts';
import { ProviderError } from './errors.ts';

export interface DetectAllOptions {
  /** Upper bound for each provider's `detect`, in milliseconds. */
  readonly timeoutMs?: number;
}

const DEFAULT_DETECT_TIMEOUT_MS = 15_000;

/** The set of providers this process can use, keyed by id. */
export class ProviderRegistry {
  private readonly providers = new Map<ProviderId, AgentProvider>();

  register(provider: AgentProvider): this {
    if (this.providers.has(provider.id)) {
      throw new ProviderError('invalid-input', `provider "${provider.id}" is already registered`, {
        providerId: provider.id,
      });
    }
    this.providers.set(provider.id, provider);
    return this;
  }

  has(id: ProviderId): boolean {
    return this.providers.has(id);
  }

  get(id: ProviderId): AgentProvider {
    const provider = this.providers.get(id);
    if (provider === undefined) {
      throw new ProviderError('unknown-provider', `no provider registered as "${id}"`, {
        providerId: id,
      });
    }
    return provider;
  }

  list(): AgentProvider[] {
    return [...this.providers.values()];
  }

  summaries(): ProviderSummary[] {
    return this.list().map((provider) => provider.summary());
  }

  /**
   * Detect every provider in parallel. A provider whose detection throws or times out is reported
   * as not installed with the reason in `problems`, so one broken provider never hides the rest.
   */
  async detectAll(options: DetectAllOptions = {}): Promise<ProviderDetection[]> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_DETECT_TIMEOUT_MS;
    return Promise.all(this.list().map((provider) => detectWithTimeout(provider, timeoutMs)));
  }
}

async function detectWithTimeout(
  provider: AgentProvider,
  timeoutMs: number,
): Promise<ProviderDetection> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new ProviderError('timeout', `detection took longer than ${String(timeoutMs)} ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([provider.detect({ signal: controller.signal }), timeout]);
  } catch (error) {
    return {
      providerId: provider.id,
      displayName: provider.displayName,
      installed: false,
      auth: 'unknown',
      problems: [error instanceof Error ? error.message : String(error)],
    };
  } finally {
    clearTimeout(timer);
  }
}
