import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type SidecarOutbound, SidecarOutboundSchema } from '@frisket/contracts';
import { ProviderRegistry } from '@frisket/providers';
import { FakeProvider } from '@frisket/providers/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { memorySettings } from '../settings/memory-settings.ts';
import { createSidecar } from '../sidecar.ts';
import { stubProjects } from '../projects/stub-projects.ts';
import { createTranscriptStore } from './transcript-store.ts';

let root: string;
let saved: string | null;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'frisket-sessions-')));
  await mkdir(join(root, '.frisket'));
  saved = null;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function harness(removal: Promise<void> = Promise.resolve()) {
  const out: SidecarOutbound[] = [];
  const manifest = () => ({
    version: 1 as const,
    id: 'p1',
    name: 'A',
    createdAt: '2026-12-19T09:00:00.000Z',
    updatedAt: '2026-12-19T09:00:00.000Z',
    stage: 'references' as const,
    providerId: 'fake',
    sessionId: saved,
    templateId: 'landing',
    devices: [{ id: 'desktop', label: 'Desktop', width: 1440, height: 900 }],
  });
  const store = createTranscriptStore();
  const sidecar = createSidecar(
    new ProviderRegistry().register(new FakeProvider({ id: 'fake' })),
    {
      write: (line) => out.push(SidecarOutboundSchema.parse(JSON.parse(line))),
      log: () => undefined,
    },
    memorySettings(),
    stubProjects({
      remove: () => removal,
      locate: (id) =>
        id === 'p1'
          ? Promise.resolve({ rootPath: root, manifest: manifest() })
          : Promise.reject(new Error('unknown')),
      saveSession: (_id, sessionId) => {
        saved = sessionId;
        return Promise.resolve();
      },
    }),
    undefined,
    undefined,
    store,
  );
  let next = 0;
  const request = async (method: string, params: unknown) => {
    next += 1;
    const id = `r${String(next)}`;
    await sidecar.handleLine(JSON.stringify({ v: 1, kind: 'request', id, method, params }));
    const reply = out.find((message) => message.kind !== 'event' && message.id === id);
    if (reply?.kind !== 'response') throw new Error(JSON.stringify(reply));
    return reply.result as Record<string, unknown>;
  };
  /** Resolves once a turn of the session ended; the fake provider answers within milliseconds. */
  const turnEnded = async (): Promise<void> => {
    for (let tries = 0; tries < 200; tries += 1) {
      const ended = out.some(
        (message) =>
          message.kind === 'event' &&
          message.event.type === 'session.event' &&
          message.event.event.type === 'done',
      );
      if (ended) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the turn did not end');
  };
  return { sidecar, store, request, turnEnded };
}

describe('project sessions', () => {
  it('stores the conversation, saves the provider session and resumes it next time', async () => {
    const first = harness();
    const started = await first.request('session.start', {
      providerId: 'fake',
      cwd: root,
      projectId: 'p1',
    });
    expect(started.resumed).toBe(false);
    const sessionId = started.sessionId as string;
    const { turnId } = await first.request('session.send', { sessionId, text: 'make it blue' });
    await first.turnEnded();
    await first.request('session.close', { sessionId });
    await first.sidecar.shutdown();

    expect(saved).toMatch(/^fake-/);
    const read = await first.store.read(root);
    expect(read.skippedLines).toBe(0);
    expect(read.lines.find((line) => line.kind === 'prompt')).toMatchObject({
      turnId,
      text: 'make it blue',
    });
    const types = read.lines.flatMap((line) => (line.kind === 'event' ? [line.event.type] : []));
    expect(types[0]).toBe('started');
    expect(types).toContain('done');

    // A later run of the app: the stored lines are served and the saved session is resumed.
    const second = harness();
    const stored = await second.request('transcripts.read', { projectId: 'p1' });
    expect(stored.skippedLines).toBe(0);
    const storedLines = stored.lines as { kind: string; text?: string }[];
    expect(storedLines.map((line) => line.kind)).toContain('prompt');
    expect(storedLines.find((line) => line.kind === 'prompt')?.text).toBe('make it blue');
    expect(storedLines.filter((line) => line.kind === 'event').length).toBe(
      (await first.store.read(root)).lines.filter((line) => line.kind === 'event').length,
    );
    const again = await second.request('session.start', {
      providerId: 'fake',
      cwd: root,
      projectId: 'p1',
    });
    expect(again.resumed).toBe(true);
    // The provider got the saved id, so its conversation (and the saved id) stay the same.
    const savedBefore = saved;
    await second.request('session.send', { sessionId: again.sessionId, text: 'and again' });
    await second.turnEnded();
    expect(saved).toBe(savedBefore);
    await second.sidecar.shutdown();
  });

  it('starts a new conversation and marks it in the transcript when asked', async () => {
    saved = 'earlier-session';
    const { request, store, sidecar, turnEnded } = harness();
    const started = await request('session.start', {
      providerId: 'fake',
      cwd: root,
      projectId: 'p1',
      fresh: true,
    });
    expect(started.resumed).toBe(false);
    await request('session.send', { sessionId: started.sessionId, text: 'hi' });
    await turnEnded();
    await sidecar.shutdown();
    const { lines } = await store.read(root);
    expect(lines.find((line) => line.kind === 'notice')).toMatchObject({
      text: 'A new chat started here.',
    });
  });

  it('refuses a cwd that is not the project folder', async () => {
    const { sidecar, request } = harness();
    await expect(
      request('session.start', {
        providerId: 'fake',
        cwd: tmpdir(),
        projectId: 'p1',
      }),
    ).rejects.toThrow(/not the folder/);
    await sidecar.shutdown();
  });

  it('starts without a transcript when no project is named', async () => {
    const { request, sidecar } = harness();
    const started = await request('session.start', { providerId: 'fake', cwd: root });
    expect(started.resumed).toBe(false);
    await sidecar.shutdown();
  });

  it('stops writing for a project once it is removed, even if its session goes on', async () => {
    const { request, store, sidecar, turnEnded } = harness();
    const started = await request('session.start', {
      providerId: 'fake',
      cwd: root,
      projectId: 'p1',
    });
    await request('session.send', { sessionId: started.sessionId, text: 'one' });
    await turnEnded();
    await store.settled();
    await request('projects.remove', { projectId: 'p1' });
    await store.remove(root);
    // The session is still open and sends another turn after the project was removed.
    await request('session.send', { sessionId: started.sessionId, text: 'two' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await store.settled();
    expect(await readdir(join(root, '.frisket'))).toEqual([]);
    await sidecar.shutdown();
  });

  it('refuses a session that starts while its project is being removed', async () => {
    let finishRemove: () => void = () => undefined;
    const { request, store, sidecar } = harness(
      new Promise<void>((resolve) => {
        finishRemove = resolve;
      }),
    );
    const removal = request('projects.remove', { projectId: 'p1' });
    await expect(
      request('session.start', { providerId: 'fake', cwd: root, projectId: 'p1' }),
    ).rejects.toThrow(/being removed/);
    finishRemove();
    await removal;
    await store.settled();
    expect(await readdir(join(root, '.frisket'))).toEqual([]);
    // Once the removal is over (here it did not delete anything) the project can record again.
    const again = await request('session.start', {
      providerId: 'fake',
      cwd: root,
      projectId: 'p1',
    });
    expect(again.sessionId).toBeTruthy();
    await sidecar.shutdown();
  });
});
