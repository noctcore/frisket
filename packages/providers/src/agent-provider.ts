import type {
  ModelDescriptor,
  ProviderCapabilities,
  ProviderDetection,
  ProviderId,
  ProviderSummary,
} from '@frisket/contracts';

import { ProviderError } from './errors.ts';
import type { ProviderSession, SessionOptions } from './provider-session.ts';

export interface DetectOptions {
  readonly signal?: AbortSignal;
  /**
   * An executable path to test instead of the configured one, without remembering it. Providers
   * without a path override ignore it.
   */
  readonly candidatePath?: string;
}

/**
 * An agent backend, such as the Claude CLI. A provider answers three questions without side
 * effects (is it installed and signed in, what can it do, which models does it offer) and opens
 * sessions. Adding a provider is one subclass plus one `registry.register(...)` call; nothing
 * outside the provider knows which one is running.
 */
export abstract class AgentProvider {
  /** Stable id, used on the wire and in settings. Lowercase, such as `claude`. */
  abstract readonly id: ProviderId;
  /** Name shown to people, such as `Claude`. */
  abstract readonly displayName: string;

  /** Is the CLI installed, which version, is it signed in. Never throws, never prompts. */
  abstract detect(options?: DetectOptions): Promise<ProviderDetection>;

  /** Static feature flags. The UI degrades from these, never from the provider id. */
  abstract capabilities(): ProviderCapabilities;

  /** Models this provider offers. May return a static list. */
  abstract listModels(): Promise<ModelDescriptor[]>;

  /** Build the provider's session object. Called by {@link startSession} after the preflight. */
  protected abstract createSession(id: string, options: SessionOptions): ProviderSession;

  /**
   * Open a session. Refuses with a typed error when the provider is not installed or not signed
   * in, so a session never starts against a CLI that cannot answer.
   */
  async startSession(options: SessionOptions): Promise<ProviderSession> {
    await this.preflight();
    return this.createSession(crypto.randomUUID(), options);
  }

  summary(): ProviderSummary {
    return {
      providerId: this.id,
      displayName: this.displayName,
      capabilities: this.capabilities(),
    };
  }

  /** The readiness check `startSession` runs. Override when detection is too slow to repeat. */
  protected async preflight(): Promise<void> {
    const detection = await this.detect();
    if (!detection.installed) {
      throw new ProviderError('not-installed', `${this.displayName} is not installed`, {
        providerId: this.id,
      });
    }
    if (detection.auth === 'logged-out') {
      throw new ProviderError('not-authenticated', `${this.displayName} is not signed in`, {
        providerId: this.id,
      });
    }
  }
}
