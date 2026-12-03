import { ClaudeProvider, type ClaudeProviderDeps, ProviderRegistry } from '@frisket/providers';

import type { SettingsHost } from './handlers.ts';

/**
 * The providers this build ships. A new provider is registered here and nowhere else. Providers
 * read the settings they need through getters, so a change applies without a restart.
 * `claudeDeps` exists for tests (a fake runner or env); the API key opt-in and the CLI path
 * override always come from the settings.
 */
export function createDefaultRegistry(
  settings: Pick<SettingsHost, 'current'>,
  claudeDeps: Omit<ClaudeProviderDeps, 'allowApiKey' | 'claudePath'> = {},
): ProviderRegistry {
  return new ProviderRegistry().register(
    new ClaudeProvider({
      ...claudeDeps,
      allowApiKey: () => settings.current().allowApiKey,
      claudePath: () => settings.current().claudePath,
    }),
  );
}
