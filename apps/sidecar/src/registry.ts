import { ClaudeProvider, ProviderRegistry } from '@frisket/providers';

/** The providers this build ships. A new provider is registered here and nowhere else. */
export function createDefaultRegistry(): ProviderRegistry {
  return new ProviderRegistry().register(new ClaudeProvider());
}
