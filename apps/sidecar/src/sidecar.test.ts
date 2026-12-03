import { DEFAULT_SETTINGS, type SidecarOutbound, SidecarOutboundSchema } from '@frisket/contracts';
import { ProviderRegistry } from '@frisket/providers';
import { FakeProvider } from '@frisket/providers/testing';
import { describe, expect, it } from 'vitest';

import type { SettingsHost } from './handlers.ts';
import { memorySettings } from './settings/memory-settings.ts';
import { SettingsFileBlockedError } from './settings/settings-store.ts';
import { createSidecar } from './sidecar.ts';

function harness(
  registry = new ProviderRegistry().register(new FakeProvider({ id: 'fake' })),
  settings: SettingsHost = memorySettings(),
) {
  const out: SidecarOutbound[] = [];
  const logs: string[] = [];
  const sidecar = createSidecar(
    registry,
    {
      write: (line) => {
        expect(line.endsWith('\n')).toBe(true);
        out.push(SidecarOutboundSchema.parse(JSON.parse(line)));
      },
      log: (message) => logs.push(message),
    },
    settings,
  );
  const request = async (id: string, method: string, params: unknown = {}) => {
    await sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
    return out.find((message) => message.kind !== 'event' && message.id === id);
  };
  return { sidecar, out, logs, request };
}

describe('sidecar protocol', () => {
  it('announces readiness with the protocol version', () => {
    const { sidecar, out } = harness();
    sidecar.ready();
    expect(out[0]).toMatchObject({
      kind: 'event',
      event: { type: 'sidecar.ready', protocolVersion: 1 },
    });
  });

  it('answers providers.detect with the registry detections', async () => {
    const { request } = harness();
    const reply = await request('d1', 'providers.detect');
    expect(reply).toMatchObject({
      kind: 'response',
      id: 'd1',
      result: { providers: [{ providerId: 'fake', installed: true, auth: 'logged-in' }] },
    });
  });

  it('answers providers.list and providers.models', async () => {
    const { request } = harness();
    expect(await request('l1', 'providers.list')).toMatchObject({
      result: { providers: [{ providerId: 'fake', displayName: 'Fake' }] },
    });
    expect(await request('m1', 'providers.models', { providerId: 'fake' })).toMatchObject({
      result: { models: [{ id: 'fake-1' }] },
    });
  });

  it('streams a session turn as events and closes it', async () => {
    const { request, out } = harness();
    const started = await request('s1', 'session.start', { providerId: 'fake', cwd: '/tmp' });
    const sessionId =
      started?.kind === 'response' ? (started.result as { sessionId: string }).sessionId : '';
    expect(sessionId).not.toBe('');
    expect(await request('s2', 'session.send', { sessionId, text: 'hello world' })).toMatchObject({
      result: { turnId: 1 },
    });
    await expect
      .poll(() =>
        out.some(
          (message) =>
            message.kind === 'event' &&
            message.event.type === 'session.event' &&
            message.event.event.type === 'done',
        ),
      )
      .toBe(true);
    const types = out.flatMap((message) =>
      message.kind === 'event' && message.event.type === 'session.event'
        ? [message.event.event.type]
        : [],
    );
    expect(types[0]).toBe('started');
    expect(types.at(-1)).toBe('done');
    expect(await request('s3', 'session.close', { sessionId })).toMatchObject({ kind: 'response' });
    expect(await request('s4', 'session.send', { sessionId, text: 'again' })).toMatchObject({
      kind: 'error',
      error: { code: 'provider-error', providerCode: 'unknown-session' },
    });
  });

  it('reports a line that is not JSON with a null id', async () => {
    const { sidecar, out } = harness();
    await sidecar.handleLine('{not json');
    expect(out[0]).toMatchObject({ kind: 'error', id: null, error: { code: 'parse-error' } });
  });

  it('reports an unknown method with the request id', async () => {
    const { request } = harness();
    expect(await request('u1', 'providers.explode')).toMatchObject({
      kind: 'error',
      id: 'u1',
      error: { code: 'unknown-method' },
    });
  });

  it('reports invalid params', async () => {
    const { request } = harness();
    expect(await request('p1', 'providers.models', { providerId: 42 })).toMatchObject({
      kind: 'error',
      error: { code: 'invalid-params' },
    });
  });

  it('maps provider failures to typed provider errors', async () => {
    const { request } = harness();
    expect(await request('x1', 'providers.models', { providerId: 'codex' })).toMatchObject({
      kind: 'error',
      error: { code: 'provider-error', providerCode: 'unknown-provider' },
    });
  });

  it('closes open sessions on shutdown', async () => {
    const { sidecar, request } = harness();
    await request('s1', 'session.start', { providerId: 'fake', cwd: '/tmp' });
    await sidecar.shutdown();
    expect(await request('s2', 'session.close', { sessionId: 'anything' })).toMatchObject({
      kind: 'error',
    });
  });
});

describe('settings methods', () => {
  it('answers settings.get with the settings and no recovery', async () => {
    const { request } = harness();
    expect(await request('g1', 'settings.get')).toEqual({
      v: 1,
      kind: 'response',
      id: 'g1',
      result: { settings: DEFAULT_SETTINGS, recovery: null },
    });
  });

  it('applies a settings.update patch and returns the new settings to every later get', async () => {
    const { request } = harness();
    expect(
      await request('u1', 'settings.update', { theme: 'dark', allowApiKey: true }),
    ).toMatchObject({
      kind: 'response',
      result: { settings: { theme: 'dark', allowApiKey: true } },
    });
    expect(await request('g2', 'settings.get')).toMatchObject({
      result: { settings: { ...DEFAULT_SETTINGS, theme: 'dark', allowApiKey: true } },
    });
  });

  it.each([
    ['an unknown field', { colour: 'pink' }],
    ['a relative projects folder', { projectsFolder: 'Projects' }],
    ['the version', { version: 2 }],
  ])('refuses %s as invalid params', async (_label, patch) => {
    const { request } = harness();
    expect(await request('u2', 'settings.update', patch)).toMatchObject({
      kind: 'error',
      error: { code: 'invalid-params' },
    });
  });
});

describe('error messages on the wire', () => {
  const failingSettings = (error: Error): SettingsHost => ({
    ...memorySettings(),
    update: () => Promise.reject(error),
  });

  it('sends a blocked settings file as a typed settings-error without a path', async () => {
    const { request, logs } = harness(undefined, failingSettings(new SettingsFileBlockedError()));
    const reply = await request('b1', 'settings.update', { theme: 'dark' });
    expect(reply).toMatchObject({
      kind: 'error',
      error: { code: 'settings-error', settingsCode: 'settings-file-blocked' },
    });
    expect(JSON.stringify(reply)).not.toMatch(/[\\/]/);
    expect(logs.some((line) => line.includes('settings.update failed'))).toBe(true);
  });

  it('keeps the path of a file system error in the log, not on the wire', async () => {
    const fsError = Object.assign(
      new Error("EACCES: permission denied, open '/Users/someone/Library/settings.json'"),
      { code: 'EACCES', syscall: 'open' },
    );
    const { request, logs } = harness(undefined, failingSettings(fsError));
    const reply = await request('b2', 'settings.update', { theme: 'dark' });
    expect(reply).toMatchObject({
      kind: 'error',
      error: { code: 'internal-error', message: 'a file system operation failed (EACCES)' },
    });
    expect(logs.join('\n')).toContain('/Users/someone');
  });
});
