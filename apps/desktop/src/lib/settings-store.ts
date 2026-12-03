import type { Settings, SettingsPatch, SettingsRecovery } from '@frisket/contracts';

import type { SidecarClient } from './sidecar-client.ts';

export type SettingsState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | {
      readonly status: 'ready';
      readonly settings: Settings;
      /** Set when the settings file was unusable at startup and the defaults are in use. */
      readonly recovery: SettingsRecovery | null;
    }
  | { readonly status: 'failed'; readonly message: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The UI's copy of the settings, shared by every component through one instance per client, so
 * a change saved in one place shows everywhere at once. The sidecar owns the file; this only
 * mirrors what `settings.get` and `settings.update` return. Framework free, so it is testable
 * without a DOM; `useSettings` adapts it to React.
 */
export class SettingsStore {
  private readonly client: SidecarClient;
  private state: SettingsState = { status: 'idle' };
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | null = null;
  /** Bumped on every successful update, so a slow `settings.get` never overwrites a newer save. */
  private revision = 0;

  constructor(client: SidecarClient) {
    this.client = client;
  }

  readonly getSnapshot = (): SettingsState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Fetch the settings. Concurrent calls share one request; `force` asks again after a failure. */
  load(force = false): Promise<void> {
    if (this.loading !== null) return this.loading;
    if (!force && this.state.status === 'ready') return Promise.resolve();
    const revision = this.revision;
    if (this.state.status !== 'ready') this.set({ status: 'loading' });
    this.loading = this.client
      .request('settings.get', {})
      .then(({ settings, recovery }) => {
        if (this.revision === revision) this.set({ status: 'ready', settings, recovery });
      })
      .catch((error: unknown) => {
        if (this.state.status !== 'ready')
          this.set({ status: 'failed', message: messageOf(error) });
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /**
   * Save a partial change. Resolves with the saved settings and shows them to every subscriber;
   * rejects with the sidecar's error and leaves the shown settings as they were.
   */
  async update(patch: SettingsPatch): Promise<Settings> {
    const { settings } = await this.client.request('settings.update', patch);
    this.revision += 1;
    const recovery = this.state.status === 'ready' ? this.state.recovery : null;
    this.set({ status: 'ready', settings, recovery });
    return settings;
  }

  private set(state: SettingsState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}

const stores = new WeakMap<SidecarClient, SettingsStore>();

/** The one settings store for `client`. */
export function settingsStoreFor(client: SidecarClient): SettingsStore {
  let store = stores.get(client);
  if (store === undefined) {
    store = new SettingsStore(client);
    stores.set(client, store);
  }
  return store;
}
