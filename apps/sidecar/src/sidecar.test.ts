import {
  DEFAULT_SETTINGS,
  type DevServerStatus,
  type SidecarEvent,
  type SidecarOutbound,
  SidecarOutboundSchema,
} from '@frisket/contracts';
import { ProviderRegistry } from '@frisket/providers';
import { FakeProvider } from '@frisket/providers/testing';
import { describe, expect, it } from 'vitest';

import { now } from './clock.ts';
import { createGrantStore, GRANT_TTL_MS, type GrantStore } from './grants/grant-store.ts';
import type { SettingsHost } from './handlers.ts';
import { ProjectOperationError } from './projects/errors.ts';
import type { ProjectsHost } from './projects/projects-host.ts';
import { stubProjects } from './projects/stub-projects.ts';
import { memorySettings } from './settings/memory-settings.ts';
import { SettingsFileBlockedError } from './settings/settings-store.ts';
import { createSidecar } from './sidecar.ts';
import { createDevServers } from './devserver/dev-servers.ts';

function harness(
  registry = new ProviderRegistry().register(new FakeProvider({ id: 'fake' })),
  settings: SettingsHost = memorySettings(),
  projects: ProjectsHost = stubProjects(),
  grants: GrantStore = createGrantStore({ now }),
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
    projects,
    grants,
  );
  const request = async (id: string, method: string, params: unknown = {}) => {
    await sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
    return out.find((message) => message.kind !== 'event' && message.id === id);
  };
  /** A grant as the shell would get it after a native dialog: `grants.issue` on the wire. */
  const grant = async (kind: string, path: string): Promise<string> => {
    const reply = await request(`grant-${kind}-${path}`, 'grants.issue', { kind, path });
    if (reply?.kind !== 'response')
      throw new Error(`grants.issue failed: ${JSON.stringify(reply)}`);
    return (reply.result as { grantId: string }).grantId;
  };
  return { sidecar, out, logs, request, grant };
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

  it('refuses a reply that names another session, leaving the request pending', async () => {
    const asking = new FakeProvider({
      id: 'fake',
      script: () => [
        { type: 'permission', toolName: 'Bash', input: { command: 'ls' } },
        { type: 'text', text: 'listed' },
      ],
    });
    const { request, out } = harness(new ProviderRegistry().register(asking));
    const startSession = async (id: string): Promise<string> => {
      const started = await request(id, 'session.start', { providerId: 'fake', cwd: '/tmp' });
      return started?.kind === 'response'
        ? (started.result as { sessionId: string }).sessionId
        : '';
    };
    const sessionA = await startSession('a1');
    const sessionB = await startSession('b1');
    const events = () =>
      out.flatMap((message) =>
        message.kind === 'event' && message.event.type === 'session.event'
          ? [message.event.event]
          : [],
      );
    const requestOf = (sessionId: string) =>
      events().find(
        (event) => event.type === 'permission-request' && event.sessionId === sessionId,
      );
    await request('a2', 'session.send', { sessionId: sessionA, text: 'list files' });
    await request('b2', 'session.send', { sessionId: sessionB, text: 'list files' });
    await expect.poll(() => requestOf(sessionA)).toBeTruthy();
    await expect.poll(() => requestOf(sessionB)).toBeTruthy();
    const askedA = requestOf(sessionA);
    const requestIdA = askedA?.type === 'permission-request' ? askedA.requestId : '';
    // Both sessions number their requests the same way, so make B's request id differ by
    // answering it first; A's id then names nothing open in B.
    const askedB = requestOf(sessionB);
    const requestIdB = askedB?.type === 'permission-request' ? askedB.requestId : '';
    expect(
      await request('b3', 'session.permission-reply', {
        sessionId: sessionB,
        requestId: requestIdB,
        decision: 'allow-once',
      }),
    ).toMatchObject({ kind: 'response' });
    await expect
      .poll(() => events().some((event) => event.type === 'done' && event.sessionId === sessionB))
      .toBe(true);

    expect(
      await request('x1', 'session.permission-reply', {
        sessionId: sessionB,
        requestId: requestIdA,
        decision: 'allow-once',
      }),
    ).toMatchObject({ kind: 'error', error: { providerCode: 'invalid-input' } });
    expect(events().some((event) => event.type === 'done' && event.sessionId === sessionA)).toBe(
      false,
    );
    expect(
      await request('a3', 'session.permission-reply', {
        sessionId: sessionA,
        requestId: requestIdA,
        decision: 'allow-once',
      }),
    ).toMatchObject({ kind: 'response' });
    await expect
      .poll(() => events().some((event) => event.type === 'done' && event.sessionId === sessionA))
      .toBe(true);
  });

  it('forwards a permission request and routes the reply back to the session', async () => {
    const asking = new FakeProvider({
      id: 'fake',
      script: () => [
        { type: 'permission', toolName: 'Bash', input: { command: 'ls' } },
        { type: 'text', text: 'listed' },
      ],
    });
    const { request, out } = harness(new ProviderRegistry().register(asking));
    const started = await request('s1', 'session.start', { providerId: 'fake', cwd: '/tmp' });
    const sessionId =
      started?.kind === 'response' ? (started.result as { sessionId: string }).sessionId : '';
    await request('s2', 'session.send', { sessionId, text: 'list files' });
    const sessionEvents = () =>
      out.flatMap((message) =>
        message.kind === 'event' && message.event.type === 'session.event'
          ? [message.event.event]
          : [],
      );
    await expect
      .poll(() => sessionEvents().find((event) => event.type === 'permission-request'))
      .toMatchObject({ toolName: 'Bash', projectPath: '/tmp' });
    const asked = sessionEvents().find((event) => event.type === 'permission-request');
    const requestId = asked?.type === 'permission-request' ? asked.requestId : '';
    expect(
      await request('p1', 'session.permission-reply', {
        sessionId,
        requestId,
        decision: 'allow-once',
      }),
    ).toMatchObject({ kind: 'response', result: {} });
    await expect.poll(() => sessionEvents().at(-1)?.type).toBe('done');
    expect(
      await request('p2', 'session.permission-reply', { sessionId, requestId, decision: 'deny' }),
    ).toMatchObject({
      kind: 'error',
      error: { code: 'provider-error', providerCode: 'invalid-input' },
    });
    expect(
      await request('p3', 'session.permission-reply', { sessionId, requestId, decision: 'maybe' }),
    ).toMatchObject({ kind: 'error', error: { code: 'invalid-params' } });
  });

  it('keeps no session approval when the mode always asks, and drops old ones on the switch', async () => {
    const asking = new FakeProvider({
      id: 'fake',
      script: () => [{ type: 'permission', toolName: 'Bash', input: { command: 'ls' } }],
    });
    const { request, out } = harness(new ProviderRegistry().register(asking));
    const started = await request('s1', 'session.start', { providerId: 'fake', cwd: '/tmp' });
    const sessionId =
      started?.kind === 'response' ? (started.result as { sessionId: string }).sessionId : '';
    const sessionEvents = () =>
      out.flatMap((message) =>
        message.kind === 'event' && message.event.type === 'session.event'
          ? [message.event.event]
          : [],
      );
    const asks = () => sessionEvents().filter((event) => event.type === 'permission-request');
    const turnsDone = () => sessionEvents().filter((event) => event.type === 'done').length;
    const answer = async (id: string, count: number) => {
      await expect.poll(() => asks().length).toBe(count);
      const asked = asks().at(-1);
      const requestId = asked?.type === 'permission-request' ? asked.requestId : '';
      await request(id, 'session.permission-reply', {
        sessionId,
        requestId,
        decision: 'allow-session',
      });
    };

    // Default mode: allow-session holds, so the second turn runs without asking.
    await request('t1', 'session.send', { sessionId, text: 'one' });
    await answer('r1', 1);
    await expect.poll(turnsDone).toBe(1);
    await request('t2', 'session.send', { sessionId, text: 'two' });
    await expect.poll(turnsDone).toBe(2);
    expect(asks()).toHaveLength(1);

    // Switching the chat to always-ask forgets it, and a new allow-session counts only once.
    expect(
      await request('u1', 'session.setPermissionMode', { sessionId, mode: 'always-ask' }),
    ).toMatchObject({ kind: 'response', result: {} });
    await request('t3', 'session.send', { sessionId, text: 'three' });
    await answer('r3', 2);
    await expect.poll(turnsDone).toBe(3);
    expect(
      sessionEvents()
        .filter((event) => event.type === 'permission-resolved')
        .at(-1),
    ).toMatchObject({
      outcome: 'allow-once',
    });
    await request('t4', 'session.send', { sessionId, text: 'four' });
    await expect.poll(() => asks().length).toBe(3);
    await request('c1', 'session.close', { sessionId });
  });

  it('starts a chat in the settings default or its own mode, and keeps it when settings change', async () => {
    const asking = new FakeProvider({
      id: 'fake',
      script: () => [{ type: 'permission', toolName: 'Bash', input: { command: 'ls' } }],
    });
    const { request, out } = harness(new ProviderRegistry().register(asking));
    const asked = () =>
      out.filter(
        (message) =>
          message.kind === 'event' &&
          message.event.type === 'session.event' &&
          message.event.event.type === 'permission-request',
      ).length;
    const doneOf = (id: string) => () =>
      out.filter(
        (message) =>
          message.kind === 'event' &&
          message.event.type === 'session.event' &&
          message.event.event.sessionId === id &&
          message.event.event.type === 'done',
      ).length;
    const start = async (id: string, extra: object = {}) => {
      const started = await request(id, 'session.start', {
        providerId: 'fake',
        cwd: '/tmp',
        ...extra,
      });
      return started?.kind === 'response'
        ? (started.result as { sessionId: string }).sessionId
        : '';
    };

    await request('u1', 'settings.update', { permissionMode: 'dont-ask' });
    const open = await start('s1');
    await request('t1', 'session.send', { sessionId: open, text: 'one' });
    await expect.poll(doneOf(open)).toBe(1);
    expect(asked()).toBe(0);

    // Settings now change only the default: the open chat keeps running without asking.
    await request('u2', 'settings.update', { permissionMode: 'always-ask' });
    await request('t2', 'session.send', { sessionId: open, text: 'two' });
    await expect.poll(doneOf(open)).toBe(2);
    expect(asked()).toBe(0);

    // A chat started with its own mode uses it instead of the default.
    const own = await start('s2', { permissionMode: 'dont-ask' });
    await request('t3', 'session.send', { sessionId: own, text: 'three' });
    await expect.poll(doneOf(own)).toBe(1);
    expect(asked()).toBe(0);

    expect(
      await request('m1', 'session.setPermissionMode', { sessionId: 'nope', mode: 'dont-ask' }),
    ).toMatchObject({ kind: 'error', error: { providerCode: 'unknown-session' } });
    expect(
      await request('m2', 'session.setPermissionMode', { sessionId: own, mode: 'yolo' }),
    ).toMatchObject({ kind: 'error', error: { code: 'invalid-params' } });
  });

  it('changes a chat model from its next turn and refuses a provider that cannot switch', async () => {
    const registry = new ProviderRegistry()
      .register(new FakeProvider({ id: 'fake' }))
      .register(new FakeProvider({ id: 'fixed', switchModel: false }));
    const { request, out } = harness(registry);
    const startedModels = () =>
      out.flatMap((message) =>
        message.kind === 'event' &&
        message.event.type === 'session.event' &&
        message.event.event.type === 'started'
          ? [message.event.event.model]
          : [],
      );
    const started = await request('s1', 'session.start', {
      providerId: 'fake',
      cwd: '/tmp',
      model: 'a',
    });
    const sessionId =
      started?.kind === 'response' ? (started.result as { sessionId: string }).sessionId : '';
    await request('t1', 'session.send', { sessionId, text: 'one' });
    await expect.poll(startedModels).toEqual(['a']);
    expect(await request('m1', 'session.setModel', { sessionId, model: 'b' })).toMatchObject({
      kind: 'response',
      result: {},
    });
    await expect
      .poll(
        () =>
          out.filter(
            (m) =>
              m.kind === 'event' &&
              m.event.type === 'session.event' &&
              m.event.event.type === 'done',
          ).length,
      )
      .toBe(1);
    await request('t2', 'session.send', { sessionId, text: 'two' });
    await expect.poll(startedModels).toEqual(['a', 'b']);
    expect(await request('m2', 'session.setModel', { sessionId, model: null })).toMatchObject({
      kind: 'response',
    });
    expect(
      await request('m3', 'session.setModel', { sessionId: 'nope', model: 'b' }),
    ).toMatchObject({
      kind: 'error',
      error: { providerCode: 'unknown-session' },
    });
    expect(await request('m4', 'session.setModel', { sessionId, model: '' })).toMatchObject({
      kind: 'error',
      error: { code: 'invalid-params' },
    });
    const fixed = await request('s2', 'session.start', { providerId: 'fixed', cwd: '/tmp' });
    const fixedId =
      fixed?.kind === 'response' ? (fixed.result as { sessionId: string }).sessionId : '';
    expect(
      await request('m5', 'session.setModel', { sessionId: fixedId, model: 'b' }),
    ).toMatchObject({
      kind: 'error',
      error: { providerCode: 'unsupported' },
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

describe('project methods on the wire', () => {
  const manifest = {
    version: 1 as const,
    id: 'p1',
    name: 'Ledgerly',
    createdAt: '2026-12-03T09:00:00.000Z',
    updatedAt: '2026-12-03T09:00:00.000Z',
    stage: 'references' as const,
    providerId: 'claude',
    sessionId: null,
    templateId: 'landing',
    devices: [{ id: 'mobile', label: 'Mobile', width: 390, height: 844 }],
  };
  const project = {
    status: 'available' as const,
    id: 'p1',
    name: 'Ledgerly',
    rootPath: 'C:\\Users\\me\\Frisket\\ledgerly',
    stage: 'references' as const,
    createdAt: manifest.createdAt,
    updatedAt: manifest.updatedAt,
    lastOpenedAt: manifest.createdAt,
  };

  it('relays create, list, open, rename and remove to the projects host', async () => {
    const calls: unknown[] = [];
    const projects = stubProjects({
      create: (input) => {
        calls.push(['create', input]);
        return Promise.resolve({ project, manifest });
      },
      list: () => Promise.resolve([project]),
      open: (id) => {
        calls.push(['open', id]);
        return Promise.resolve({ project, manifest });
      },
      rename: (id, name) => {
        calls.push(['rename', id, name]);
        return Promise.resolve({ project, manifest });
      },
      remove: (id) => {
        calls.push(['remove', id]);
        return Promise.resolve();
      },
    });
    const { request, grant } = harness(undefined, undefined, projects);
    const grantId = await grant('project-location', 'D:\\Sites\\ledgerly');
    const created = await request('c1', 'projects.create', {
      name: 'Ledgerly',
      templateId: 'landing',
      location: { kind: 'picked', grantId },
    });
    expect(created).toMatchObject({ kind: 'response', result: { project, manifest } });
    expect(await request('c2', 'projects.list')).toMatchObject({
      kind: 'response',
      result: { projects: [project] },
    });
    expect(await request('c3', 'projects.open', { projectId: 'p1' })).toMatchObject({
      kind: 'response',
    });
    expect(await request('c4', 'projects.rename', { projectId: 'p1', name: 'L2' })).toMatchObject({
      kind: 'response',
    });
    expect(await request('c5', 'projects.remove', { projectId: 'p1' })).toMatchObject({
      kind: 'response',
      result: {},
    });
    expect(calls).toEqual([
      [
        'create',
        {
          name: 'Ledgerly',
          templateId: 'landing',
          location: { kind: 'picked', path: 'D:\\Sites\\ledgerly' },
        },
      ],
      ['open', 'p1'],
      ['rename', 'p1', 'L2'],
      ['remove', 'p1'],
    ]);
  });

  it('sends a project failure as a typed project-error', async () => {
    const projects = stubProjects({
      open: () =>
        Promise.reject(new ProjectOperationError('folder-missing', 'The folder is gone.')),
    });
    const { request } = harness(undefined, undefined, projects);
    expect(await request('e1', 'projects.open', { projectId: 'p1' })).toMatchObject({
      kind: 'error',
      error: {
        code: 'project-error',
        projectCode: 'folder-missing',
        message: 'The folder is gone.',
      },
    });
  });

  it.each([
    [
      'a picked path instead of a grant',
      { name: 'x', templateId: 'landing', location: { kind: 'picked', path: '/tmp/x' } },
    ],
    [
      'a path on a default location',
      { name: 'x', templateId: 'landing', location: { kind: 'default', path: '/tmp/x' } },
    ],
    ['a template id with a separator', { name: 'x', templateId: '../evil' }],
  ])('refuses %s as invalid params', async (_label, params) => {
    const { request } = harness();
    expect(await request('v1', 'projects.create', params)).toMatchObject({
      kind: 'error',
      error: { code: 'invalid-params' },
    });
  });
});

describe('settings.update and the projects folder', () => {
  it('refuses a projects folder the projects host refuses, and saves nothing', async () => {
    const settings = memorySettings();
    const projects = stubProjects({
      checkProjectsFolder: () =>
        Promise.reject(
          new ProjectOperationError(
            'unsafe-location',
            'The projects folder cannot be inside a project.',
          ),
        ),
    });
    const { request, grant } = harness(undefined, settings, projects);
    const grantId = await grant('projects-folder', '/home/me/Frisket/alpha/app');
    expect(await request('s1', 'settings.update', { projectsFolder: { grantId } })).toMatchObject({
      kind: 'error',
      error: { code: 'project-error', projectCode: 'unsafe-location' },
    });
    expect(settings.current().projectsFolder).toBeNull();
  });

  it('asks the projects host only when the folder changes to a path', async () => {
    const checked: string[] = [];
    const projects = stubProjects({
      checkProjectsFolder: (folder) => {
        checked.push(folder);
        return Promise.resolve();
      },
    });
    const { request, grant } = harness(undefined, undefined, projects);
    await request('s2', 'settings.update', { theme: 'dark' });
    await request('s3', 'settings.update', { projectsFolder: null });
    const grantId = await grant('projects-folder', '/home/me/Frisket');
    await request('s4', 'settings.update', { projectsFolder: { grantId } });
    expect(checked).toEqual(['/home/me/Frisket']);
  });
});

describe('grants', () => {
  function createRecorder() {
    const created: unknown[] = [];
    const projects = stubProjects({
      create: (input) => {
        created.push(input.location);
        return Promise.reject(new ProjectOperationError('not-empty', 'Pick an empty folder.'));
      },
    });
    return { created, projects };
  }
  const pickedCreate = (grantId: string) => ({
    name: 'A',
    templateId: 'landing',
    location: { kind: 'picked', grantId },
  });
  const grantInvalid = { kind: 'error', error: { code: 'grant-invalid' } };

  it('refuses a grant id the sidecar never issued', async () => {
    const { created, projects } = createRecorder();
    const { request } = harness(undefined, undefined, projects);
    expect(
      await request('g1', 'projects.create', pickedCreate('0b9d3a52-6a3e-4f43-9a51-3f8e2b7c1d10')),
    ).toMatchObject(grantInvalid);
    expect(created).toEqual([]);
  });

  it('uses a grant once, even when the create it was used for fails', async () => {
    const { created, projects } = createRecorder();
    const { request, grant } = harness(undefined, undefined, projects);
    const grantId = await grant('project-location', '/Users/me/Sites/a');
    expect(await request('g2', 'projects.create', pickedCreate(grantId))).toMatchObject({
      error: { code: 'project-error', projectCode: 'not-empty' },
    });
    expect(await request('g3', 'projects.create', pickedCreate(grantId))).toMatchObject(
      grantInvalid,
    );
    expect(created).toEqual([{ kind: 'picked', path: '/Users/me/Sites/a' }]);
  });

  it('refuses an expired grant', async () => {
    let clock = Date.parse('2026-12-04T10:00:00.000Z');
    const grants = createGrantStore({ now: () => new Date(clock) });
    const { created, projects } = createRecorder();
    const { request, grant } = harness(undefined, undefined, projects, grants);
    const grantId = await grant('project-location', '/Users/me/Sites/a');
    clock += GRANT_TTL_MS;
    expect(await request('g4', 'projects.create', pickedCreate(grantId))).toMatchObject(
      grantInvalid,
    );
    expect(created).toEqual([]);
  });

  it('refuses a grant of another kind and uses it up', async () => {
    const settings = memorySettings();
    const { created, projects } = createRecorder();
    const { request, grant } = harness(undefined, settings, projects);
    const folder = await grant('project-location', '/bin');
    expect(
      await request('g5', 'settings.update', { claudePath: { grantId: folder } }),
    ).toMatchObject(grantInvalid);
    expect(await request('g6', 'projects.create', pickedCreate(folder))).toMatchObject(
      grantInvalid,
    );
    const cli = await grant('claude-cli', '/usr/local/bin/claude');
    expect(await request('g7', 'projects.create', pickedCreate(cli))).toMatchObject(grantInvalid);
    expect(created).toEqual([]);
    expect(settings.current().claudePath).toBeNull();
  });

  it('refuses a raw path for the projects folder and the claude path', async () => {
    const settings = memorySettings();
    const { request } = harness(undefined, settings);
    for (const patch of [{ projectsFolder: '/Users/me/Frisket' }, { claudePath: '/bin/sh' }]) {
      expect(await request('g8', 'settings.update', patch)).toMatchObject({
        kind: 'error',
        error: { code: 'invalid-params' },
      });
    }
    expect(settings.current()).toEqual(DEFAULT_SETTINGS);
  });

  it('saves granted paths, and a bad grant in the same patch leaves the good one usable', async () => {
    const settings = memorySettings();
    const { request, grant } = harness(undefined, settings);
    const folder = await grant('projects-folder', '/Users/me/Frisket');
    expect(
      await request('g9', 'settings.update', {
        projectsFolder: { grantId: folder },
        claudePath: { grantId: '0b9d3a52-6a3e-4f43-9a51-3f8e2b7c1d10' },
      }),
    ).toMatchObject(grantInvalid);
    expect(settings.current().projectsFolder).toBeNull();
    const cli = await grant('claude-cli', '/opt/claude/bin/claude');
    expect(
      await request('g10', 'settings.update', {
        projectsFolder: { grantId: folder },
        claudePath: { grantId: cli },
      }),
    ).toMatchObject({ kind: 'response' });
    expect(settings.current()).toMatchObject({
      projectsFolder: '/Users/me/Frisket',
      claudePath: '/opt/claude/bin/claude',
    });
    expect(await request('g11', 'settings.update', { claudePath: { grantId: cli } })).toMatchObject(
      grantInvalid,
    );
  });

  it('keeps using paths an earlier build saved as raw strings, and never takes a new one', async () => {
    const saved = {
      ...DEFAULT_SETTINGS,
      projectsFolder: '/Users/me/Old projects',
      claudePath: '/opt/old/claude',
    };
    const settings = memorySettings(saved);
    const { request, grant } = harness(undefined, settings);
    expect(await request('l1', 'settings.get')).toMatchObject({ result: { settings: saved } });
    expect(await request('l2', 'settings.update', { theme: 'dark' })).toMatchObject({
      result: { settings: { ...saved, theme: 'dark' } },
    });
    expect(await request('l3', 'settings.update', { claudePath: '/opt/new/claude' })).toMatchObject(
      { error: { code: 'invalid-params' } },
    );
    expect(settings.current().claudePath).toBe('/opt/old/claude');
    // Replacing or clearing it works the new way.
    const cli = await grant('claude-cli', '/opt/new/claude');
    await request('l4', 'settings.update', { claudePath: { grantId: cli } });
    expect(settings.current().claudePath).toBe('/opt/new/claude');
    await request('l5', 'settings.update', { projectsFolder: null });
    expect(settings.current().projectsFolder).toBeNull();
  });

  it('tests a claude-cli grant without using it up, then saves it', async () => {
    const settings = memorySettings();
    const registry = new ProviderRegistry().register(new FakeProvider({ id: 'fake' }));
    const { request, grant } = harness(registry, settings);
    const cli = await grant('claude-cli', '/opt/claude/bin/claude');
    const params = { providerId: 'fake', candidateGrantId: cli };
    expect(await request('g12', 'providers.detect', params)).toMatchObject({ kind: 'response' });
    expect(await request('g13', 'providers.detect', params)).toMatchObject({ kind: 'response' });
    expect(await request('g14', 'settings.update', { claudePath: { grantId: cli } })).toMatchObject(
      { kind: 'response' },
    );
    expect(await request('g15', 'providers.detect', params)).toMatchObject(grantInvalid);
  });
});

describe('devserver methods on the wire', () => {
  function devHarness() {
    const calls: string[] = [];
    const status = (projectId: string, state: DevServerStatus['state']): DevServerStatus => ({
      projectId,
      state,
      url: null,
      port: null,
      restarts: 0,
      packageManager: null,
      failure: null,
    });
    const out: SidecarOutbound[] = [];
    let emit: (event: SidecarEvent) => void = () => undefined;
    const sidecar = createSidecar(
      new ProviderRegistry(),
      {
        write: (line) => out.push(SidecarOutboundSchema.parse(JSON.parse(line))),
        log: () => undefined,
      },
      memorySettings(),
      stubProjects({
        remove: (projectId) => {
          calls.push(`remove ${projectId}`);
          return Promise.resolve();
        },
      }),
      createGrantStore({ now }),
      (send) => {
        emit = send;
        return {
          start: (projectId) => {
            calls.push(`start ${projectId}`);
            return Promise.resolve(status(projectId, 'installing'));
          },
          stop: (projectId) => {
            calls.push(`stop ${projectId}`);
            return Promise.resolve(status(projectId, 'stopped'));
          },
          status: (projectId) => status(projectId, 'running'),
          stopAll: () => {
            calls.push('stopAll');
            return Promise.resolve();
          },
        };
      },
    );
    const request = async (id: string, method: string, params: unknown) => {
      await sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
      return out.find((message) => message.kind !== 'event' && message.id === id);
    };
    return {
      sidecar,
      calls,
      out,
      request,
      emit: (event: SidecarEvent) => {
        emit(event);
      },
    };
  }

  it('relays start, status and stop, and forwards devserver events', async () => {
    const { calls, out, request, emit } = devHarness();
    expect(await request('d1', 'devserver.start', { projectId: 'p1' })).toMatchObject({
      result: { status: { projectId: 'p1', state: 'installing' } },
    });
    expect(await request('d2', 'devserver.status', { projectId: 'p1' })).toMatchObject({
      result: { status: { state: 'running' } },
    });
    expect(await request('d3', 'devserver.stop', { projectId: 'p1' })).toMatchObject({
      result: { status: { state: 'stopped' } },
    });
    expect(await request('d4', 'devserver.start', { projectId: '../x' })).toMatchObject({
      kind: 'error',
      error: { code: 'invalid-params' },
    });
    emit({ type: 'devserver.log', projectId: 'p1', phase: 'server', stream: 'stdout', line: 'hi' });
    expect(out.at(-1)).toMatchObject({ kind: 'event', event: { type: 'devserver.log' } });
    expect(calls).toEqual(['start p1', 'stop p1']);
  });

  it('stops the dev server before and after forgetting its project', async () => {
    const { calls, request } = devHarness();
    await request('r1', 'projects.remove', { projectId: 'p1' });
    expect(calls).toEqual(['stop p1', 'remove p1', 'stop p1']);
  });

  it('stops a server started while its project was being removed', async () => {
    let finishRemove: () => void = () => undefined;
    const calls: string[] = [];
    const running = new Set<string>();
    const sidecar = createSidecar(
      new ProviderRegistry(),
      { write: () => undefined, log: () => undefined },
      memorySettings(),
      stubProjects({
        remove: (projectId) => {
          calls.push(`remove ${projectId}`);
          return new Promise((resolve) => {
            finishRemove = resolve;
          });
        },
      }),
      createGrantStore({ now }),
      () => {
        const status = (projectId: string, state: DevServerStatus['state']) => ({
          projectId,
          state,
          url: null,
          port: null,
          restarts: 0,
          packageManager: null,
          failure: null,
        });
        return {
          start: (projectId) => {
            running.add(projectId);
            return Promise.resolve(status(projectId, 'starting'));
          },
          stop: (projectId) => {
            running.delete(projectId);
            return Promise.resolve(status(projectId, 'stopped'));
          },
          status: (projectId) => status(projectId, running.has(projectId) ? 'running' : 'stopped'),
          stopAll: () => Promise.resolve(),
        };
      },
    );
    const request = (id: string, method: string, params: unknown) =>
      sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
    const removing = request('r1', 'projects.remove', { projectId: 'p1' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toEqual(['remove p1']);
    // A start lands after the first stop and before the project is forgotten.
    await request('s1', 'devserver.start', { projectId: 'p1' });
    expect(running.has('p1')).toBe(true);
    finishRemove();
    await removing;
    expect(running.has('p1')).toBe(false);
  });

  it('stops every dev server on shutdown', async () => {
    const { sidecar, calls } = devHarness();
    await sidecar.shutdown();
    expect(calls).toEqual(['stopAll']);
  });

  it('starts nothing for a project removed while its dev server start was pending', async () => {
    let resolveRoot: (root: string) => void = () => undefined;
    const built: string[] = [];
    const out: SidecarOutbound[] = [];
    const sidecar = createSidecar(
      new ProviderRegistry(),
      {
        write: (line) => out.push(SidecarOutboundSchema.parse(JSON.parse(line))),
        log: () => undefined,
      },
      memorySettings(),
      stubProjects({ remove: () => Promise.resolve() }),
      createGrantStore({ now }),
      (emit) =>
        createDevServers({
          projectRoot: (projectId) =>
            stubProjects({
              rootOf: () =>
                new Promise((resolve) => {
                  resolveRoot = resolve;
                }),
            }).rootOf(projectId),
          emit,
          commandsFor: (appRoot) => {
            built.push(appRoot);
            throw new Error('no server may be built');
          },
        }),
    );
    const request = (id: string, method: string, params: unknown) =>
      sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
    const starting = request('s1', 'devserver.start', { projectId: 'p1' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await request('r1', 'projects.remove', { projectId: 'p1' });
    resolveRoot(process.cwd());
    await starting;
    expect(built).toEqual([]);
    expect(out.find((message) => message.kind === 'response' && message.id === 's1')).toMatchObject(
      { result: { status: { state: 'stopped' } } },
    );
  });
});
