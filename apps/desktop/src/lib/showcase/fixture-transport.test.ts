import { describe, expect, it } from 'vitest';

import { SidecarClient } from '../sidecar-client.ts';
import { SHOWCASE_PROJECT_ID } from './fixture-data.ts';
import { createFixtureTransport } from './fixture-transport.ts';

const client = (proposalWaiting = true) =>
  new SidecarClient(createFixtureTransport({ theme: 'dark', proposalWaiting }));
const projectId = SHOWCASE_PROJECT_ID;

describe('the showcase fixture transport', () => {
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
    expect(everything).not.toMatch(/\/Users\/|\\Users\\|shirone/i);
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
