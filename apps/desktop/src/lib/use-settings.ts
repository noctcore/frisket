import type { Settings, SettingsPatch } from '@frisket/contracts';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import type { SidecarClient } from './sidecar-client.ts';
import { type SettingsState, settingsStoreFor } from './settings-store.ts';

/**
 * Read and update the app settings. Every component using it sees the same settings, and a save
 * from any of them re-renders all of them. `update` rejects with the sidecar's error (invalid
 * value, failed write) so the caller can show it; `reload` asks again after a failed load.
 */
export function useSettings(client: SidecarClient): {
  state: SettingsState;
  update: (patch: SettingsPatch) => Promise<Settings>;
  reload: () => void;
} {
  const store = settingsStoreFor(client);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);

  useEffect(() => {
    void store.load();
  }, [store]);

  const update = useCallback((patch: SettingsPatch) => store.update(patch), [store]);
  const reload = useCallback(() => {
    void store.load(true);
  }, [store]);

  return { state, update, reload };
}
