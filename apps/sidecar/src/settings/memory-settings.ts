import { DEFAULT_SETTINGS, type Settings, SettingsSchema } from '@frisket/contracts';

import type { SettingsHost } from '../handlers.ts';

/** Settings held in memory, for tests and tools that must not touch the real settings file. */
export function memorySettings(initial: Settings = DEFAULT_SETTINGS): SettingsHost {
  let settings = initial;
  return {
    current: () => settings,
    recovery: () => null,
    update: (patch) => {
      const merged: Record<string, unknown> = { ...settings };
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined) merged[key] = value;
      }
      settings = SettingsSchema.parse(merged);
      return Promise.resolve(settings);
    },
  };
}
