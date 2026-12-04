import { DEFAULT_SETTINGS, type MethodName, type SettingsPatch } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { SettingsStore, settingsStoreFor } from './settings-store.ts';
import { SidecarClient } from './sidecar-client.ts';
import { SidecarRequestError, type SidecarTransport } from './transport.ts';

/** A transport whose answers the test releases by hand, in any order. */
function manualTransport() {
  const pending: {
    method: MethodName;
    params: unknown;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  }[] = [];
  const transport: SidecarTransport = {
    name: 'manual',
    request: (method, params) =>
      new Promise((resolve, reject) => {
        pending.push({ method, params, resolve, reject });
      }),
  };
  const next = () => {
    const call = pending.shift();
    if (call === undefined) throw new Error('no pending request');
    return call;
  };
  return { client: new SidecarClient(transport), pending, next };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SettingsStore', () => {
  it('loads once for concurrent callers and notifies subscribers', async () => {
    const { client, pending, next } = manualTransport();
    const store = new SettingsStore(client);
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().status));

    const a = store.load();
    const b = store.load();
    expect(pending).toHaveLength(1);
    next().resolve({ settings: DEFAULT_SETTINGS, recovery: null });
    await Promise.all([a, b]);

    expect(seen).toEqual(['loading', 'ready']);
    expect(store.getSnapshot()).toEqual({
      status: 'ready',
      settings: DEFAULT_SETTINGS,
      recovery: null,
    });
  });

  it('reports a failed load and loads again when forced', async () => {
    const { client, next } = manualTransport();
    const store = new SettingsStore(client);
    const first = store.load();
    next().reject(new SidecarRequestError('internal-error', 'sidecar down'));
    await first;
    expect(store.getSnapshot()).toEqual({ status: 'failed', message: 'sidecar down' });

    const second = store.load(true);
    next().resolve({ settings: DEFAULT_SETTINGS, recovery: null });
    await second;
    expect(store.getSnapshot().status).toBe('ready');
  });

  it('sends the patch, shows the saved settings to every subscriber and keeps the recovery', async () => {
    const { client, next } = manualTransport();
    const store = new SettingsStore(client);
    const recovery = { reason: 'not-json' as const, message: 'bad', backupPath: '/b.bak' };
    const loading = store.load();
    next().resolve({ settings: DEFAULT_SETTINGS, recovery });
    await loading;

    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.subscribe(() => (notified += 1));
    const saving = store.update({ theme: 'dark' });
    const call = next();
    expect([call.method, call.params]).toEqual(['settings.update', { theme: 'dark' }]);
    call.resolve({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } });
    await expect(saving).resolves.toMatchObject({ theme: 'dark' });

    expect(notified).toBe(2);
    expect(store.getSnapshot()).toEqual({
      status: 'ready',
      settings: { ...DEFAULT_SETTINGS, theme: 'dark' },
      recovery,
    });
  });

  it('rejects a failed update and keeps the settings shown before it', async () => {
    const { client, next } = manualTransport();
    const store = new SettingsStore(client);
    const loading = store.load();
    next().resolve({ settings: DEFAULT_SETTINGS, recovery: null });
    await loading;

    const saving = store.update({
      projectsFolder: { grantId: '9a7e4c2b-1d3f-4b5a-8c6e-0f2d4b6a8c1e' },
    });
    next().reject(new SidecarRequestError('internal-error', 'disk full'));
    await expect(saving).rejects.toThrow('disk full');
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', settings: DEFAULT_SETTINGS });
  });

  it('does not let a slow load overwrite a newer save', async () => {
    const { client, next } = manualTransport();
    const store = new SettingsStore(client);
    const loading = store.load(true);
    const load = next();
    const saving = store.update({ theme: 'light' });
    next().resolve({ settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
    await saving;
    load.resolve({ settings: DEFAULT_SETTINGS, recovery: null });
    await loading;
    await flush();
    expect(store.getSnapshot()).toMatchObject({ settings: { theme: 'light' } });
  });

  it('refuses an invalid patch before it reaches the sidecar', async () => {
    const { client, pending } = manualTransport();
    const store = new SettingsStore(client);
    // A path where a grant belongs: the webview never names a folder itself.
    await expect(
      store.update({ projectsFolder: '/Users/me/Frisket' } as unknown as SettingsPatch),
    ).rejects.toThrow();
    expect(pending).toHaveLength(0);
  });
});

describe('settingsStoreFor', () => {
  it('shares one store per client', () => {
    const a = manualTransport().client;
    const b = manualTransport().client;
    expect(settingsStoreFor(a)).toBe(settingsStoreFor(a));
    expect(settingsStoreFor(a)).not.toBe(settingsStoreFor(b));
  });
});
