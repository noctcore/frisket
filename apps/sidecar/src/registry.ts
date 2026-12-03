import { ClaudeProvider, ProviderRegistry } from '@frisket/providers';

import type { SettingsHost } from './handlers.ts';

/**
 * The providers this build ships. A new provider is registered here and nowhere else. Providers
 * read the settings they need through getters, so a change applies without a restart.
 */
export function createDefaultRegistry(settings: Pick<SettingsHost, 'current'>): ProviderRegistry {
  return new ProviderRegistry().register(
    new ClaudeProvider({ allowApiKey: () => settings.current().allowApiKey }),
  );
}
