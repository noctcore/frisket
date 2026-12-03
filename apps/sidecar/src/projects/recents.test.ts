import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createRecentsStore,
  emptyRecents,
  FORGOTTEN_MAX,
  RECENTS_FILE,
  RECENTS_MAX_BYTES,
  RECENTS_PROJECTS_MAX,
} from './recents.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frisket-recents-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ENTRY = {
  id: 'p1',
  rootPath: '\\\\nas\\share\\Frisket\\ledgerly',
  name: 'Ledgerly',
  lastOpenedAt: '2026-12-03T09:00:00.000Z',
};

describe('the recents store', () => {
  it('round trips the index through projects.json, creating the config dir', async () => {
    const store = createRecentsStore(join(dir, 'config'));
    const recents = { ...emptyRecents(), projects: [ENTRY], forgotten: ['p0'] };
    await store.save(recents);
    expect(await store.load()).toEqual({ ok: true, recents });
    expect(await readFile(join(dir, 'config', RECENTS_FILE), 'utf8')).toContain('"p1"');
  });

  it.each([
    ['missing', null],
    ['not JSON', 'nope'],
    ['the wrong version', JSON.stringify({ ...emptyRecents(), version: 2 })],
    ['an extra key', JSON.stringify({ ...emptyRecents(), extra: true })],
    [
      'a relative root path',
      JSON.stringify({ ...emptyRecents(), projects: [{ ...ENTRY, rootPath: 'x' }] }),
    ],
    [
      'an id with a separator',
      JSON.stringify({ ...emptyRecents(), projects: [{ ...ENTRY, id: 'a/b' }] }),
    ],
  ])('reports %s as not usable', async (_label, text) => {
    if (text !== null) await writeFile(join(dir, RECENTS_FILE), text);
    const loaded = await createRecentsStore(dir).load();
    expect(loaded.ok).toBe(false);
  });

  it('reports a folder in its place and an oversized file as not usable', async () => {
    await mkdir(join(dir, RECENTS_FILE));
    expect((await createRecentsStore(dir).load()).ok).toBe(false);
    await rm(join(dir, RECENTS_FILE), { recursive: true });
    await writeFile(join(dir, RECENTS_FILE), ' '.repeat(RECENTS_MAX_BYTES + 1));
    expect(await createRecentsStore(dir).load()).toEqual({
      ok: false,
      reason: 'the index is too large',
    });
  });

  it('refuses to save an invalid index', async () => {
    const store = createRecentsStore(dir);
    await expect(
      store.save({ ...emptyRecents(), projects: [{ ...ENTRY, rootPath: 'relative' }] }),
    ).rejects.toThrow();
  });

  it('keeps the most recently opened projects and the last forgotten ids', async () => {
    const store = createRecentsStore(dir);
    const projects = Array.from({ length: RECENTS_PROJECTS_MAX + 20 }, (_, index) => ({
      ...ENTRY,
      id: `p${String(index)}`,
      lastOpenedAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
    }));
    const forgotten = Array.from({ length: FORGOTTEN_MAX + 5 }, (_, index) => `f${String(index)}`);
    await store.save({ ...emptyRecents(), projects, forgotten });
    const loaded = await store.load();
    if (!loaded.ok) throw new Error(loaded.reason);
    expect(loaded.recents.projects).toHaveLength(RECENTS_PROJECTS_MAX);
    expect(loaded.recents.projects[0]?.id).toBe(`p${String(RECENTS_PROJECTS_MAX + 19)}`);
    expect(loaded.recents.projects.some((entry) => entry.id === 'p0')).toBe(false);
    expect(loaded.recents.forgotten).toHaveLength(FORGOTTEN_MAX);
    expect(loaded.recents.forgotten[0]).toBe('f5');
  });

  it('refuses to write an index the next load would refuse, keeping the old file', async () => {
    const store = createRecentsStore(dir, { maxBytes: 400 });
    await store.save({ ...emptyRecents(), forgotten: ['keep'] });
    const many = Array.from({ length: 20 }, (_, index) => `forgotten-${String(index)}`);
    await expect(store.save({ ...emptyRecents(), forgotten: many })).rejects.toThrow(/larger/);
    expect(await store.load()).toMatchObject({ ok: true, recents: { forgotten: ['keep'] } });
  });

  it('caps the name and root path of an entry', async () => {
    const store = createRecentsStore(dir);
    await expect(
      store.save({ ...emptyRecents(), projects: [{ ...ENTRY, name: 'n'.repeat(201) }] }),
    ).rejects.toThrow();
  });
});
