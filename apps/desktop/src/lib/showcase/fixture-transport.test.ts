import type { MethodName, MethodParams } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { SidecarClient } from '../sidecar-client.ts';
import { SHOWCASE_PROJECT_ID } from './fixture-data.ts';
import { createFixtureTransport } from './fixture-transport.ts';

const client = (proposalWaiting = true) =>
  new SidecarClient(createFixtureTransport({ theme: 'dark', proposalWaiting }));
const projectId = SHOWCASE_PROJECT_ID;

/** One sample request for every method the fixture answers, so the client parses each answer. */
const SAMPLES: readonly { [M in MethodName]: readonly [M, MethodParams<M>] }[MethodName][] = [
  ['providers.list', {}],
  ['providers.detect', {}],
  ['providers.models', { providerId: 'claude' }],
  ['toolchain.detect', {}],
  ['settings.get', {}],
  ['settings.update', { theme: 'light' }],
  ['projects.checkFolder', {}],
  ['projects.list', {}],
  ['projects.open', { projectId }],
  ['projects.rename', { projectId, name: 'Ledgerly' }],
  ['devserver.start', { projectId }],
  ['devserver.status', { projectId }],
  ['devserver.stop', { projectId }],
  ['transcripts.read', { projectId }],
  ['session.start', { providerId: 'claude', cwd: '/home/demo/Frisket/ledgerly' }],
  ['session.setPermissionMode', { sessionId: 'showcase-session', mode: 'dont-ask' }],
  ['proposals.list', { projectId }],
  ['proposals.compare', { projectId, proposalId: 'showcase-proposal-1', show: 'pre-turn' }],
  ['proposals.apply', { projectId, proposalId: 'showcase-proposal-1' }],
  ['proposals.discard', { projectId, proposalId: 'showcase-proposal-1' }],
  ['comments.list', { projectId }],
  [
    'comments.add',
    {
      projectId,
      text: 'A note',
      element: {
        stamp: 'src/App.tsx:1:1',
        index: 0,
        device: 'desktop',
        tag: 'a',
        component: null,
        text: '',
      },
    },
  ],
  ['comments.resolve', { projectId, commentId: 'showcase-comment-1', resolved: true }],
  ['comments.remove', { projectId, commentId: 'showcase-comment-1' }],
];

describe('the showcase fixture transport', () => {
  it('answers every method it handles in the contract shape', async () => {
    const sidecar = client();
    const failures: string[] = [];
    for (const [method, params] of SAMPLES) {
      try {
        await (sidecar.request as (m: MethodName, p: unknown) => Promise<unknown>)(method, params);
      } catch (error) {
        failures.push(`${method}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('answers what the boot and the screens ask, in the contract shapes', async () => {
    const sidecar = client();
    const { settings } = await sidecar.request('settings.get', {});
    expect(settings).toMatchObject({ onboarded: true, theme: 'dark' });
    const { providers } = await sidecar.request('providers.detect', {});
    expect(providers[0]).toMatchObject({ installed: true, auth: 'logged-in' });
    const { projects } = await sidecar.request('projects.list', {});
    expect(projects[0]).toMatchObject({ name: 'Ledgerly' });
    const { status } = await sidecar.request('devserver.status', { projectId });
    expect(status).toMatchObject({ state: 'running', url: 'http://127.0.0.1:5408/' });
    await sidecar.request('projects.open', { projectId });
    await sidecar.request('transcripts.read', { projectId });
    await sidecar.request('toolchain.detect', {});
  });

  it('holds no real path or user name', async () => {
    const sidecar = client();
    const everything = JSON.stringify([
      await sidecar.request('settings.get', {}),
      await sidecar.request('projects.list', {}),
      await sidecar.request('providers.detect', {}),
      await sidecar.request('proposals.list', { projectId }),
    ]);
    // No home folder of any OS but the invented /home/demo. (A check against this machine's own
    // account name is left out: the desktop UI code and its tests may not import node:os.)
    expect(everything).not.toMatch(/\/Users\/|\\Users\\|\/home\/(?!demo\/)/);
  });

  it('keeps comments and the proposal in memory like the real sidecar', async () => {
    const sidecar = client();
    expect((await sidecar.request('proposals.list', { projectId })).proposals).toHaveLength(1);
    const first = (await sidecar.request('comments.list', { projectId })).comments[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    const resolved = await sidecar.request('comments.resolve', {
      projectId,
      commentId: first.id,
      resolved: true,
    });
    expect(resolved.comment.resolvedAt).not.toBeNull();
    await sidecar.request('proposals.discard', { projectId, proposalId: 'showcase-proposal-1' });
    expect((await sidecar.request('proposals.list', { projectId })).proposals).toEqual([]);
  });

  it('starts without a proposal when asked', async () => {
    expect((await client(false).request('proposals.list', { projectId })).proposals).toEqual([]);
  });

  it('refuses a method it does not know instead of inventing an answer', async () => {
    await expect(client().request('session.send', { sessionId: 's', text: 'x' })).rejects.toThrow(
      /does not answer/,
    );
  });
});
