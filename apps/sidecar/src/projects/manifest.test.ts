import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as contracts from '@frisket/contracts';
import * as core from '@frisket/core';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';

import { checkManifest, MANIFEST_MAX_BYTES, readProjectManifest } from './manifest.ts';

/** `T` with every property and array read only, the way core declares its domain types. */
type Frozen<T> = {
  readonly [K in keyof T]: T[K] extends readonly (infer U)[] ? readonly Frozen<U>[] : T[K];
};

const FIXTURES = fileURLToPath(new URL('../fixtures/projects/', import.meta.url));
const fixture = (name: string): string => join(FIXTURES, name);

describe('core and contracts agree on the manifest', () => {
  it('has the same type on both sides', () => {
    // The sidecar is where both meet: it parses with contracts and edits with core.
    expectTypeOf<contracts.ProjectManifest>().toExtend<core.ProjectManifest>();
    expectTypeOf<core.ProjectManifest>().toEqualTypeOf<Frozen<contracts.ProjectManifest>>();
  });

  it('has the same stages and version', () => {
    expect(contracts.ProjectStageSchema.options).toEqual([...core.PROJECT_STAGES]);
    expect(contracts.PROJECT_MANIFEST_VERSION).toBe(core.PROJECT_MANIFEST_VERSION);
  });

  it('accepts what core creates, and the default devices', () => {
    const created = core.createProjectManifest({
      id: 'p1',
      name: 'New',
      providerId: 'claude',
      templateId: 'vite-react',
      now: '2026-12-03T09:00:00.000Z',
    });
    if (!created.ok) throw new Error(created.error.message);
    expect(checkManifest(JSON.parse(JSON.stringify(created.manifest)))).toEqual(created);
  });
});

describe('a core ok always means contract valid', () => {
  const T = '2026-12-03T09:00:00.000Z';
  const good: core.ProjectManifest = {
    version: 1,
    id: 'p1',
    name: 'Probe',
    createdAt: T,
    updatedAt: T,
    stage: 'references',
    providerId: 'claude',
    sessionId: null,
    templateId: 'vite-react',
    devices: [{ id: 'mobile', label: 'Mobile', width: 390, height: 844 }],
  };
  const device = good.devices[0] ?? core.DEFAULT_PROOF_DEVICES[0];
  const variants: Partial<Record<keyof core.ProjectManifest, readonly unknown[]>> = {
    id: ['../../x', 'a/b', '', 'a'.repeat(64), 'a'.repeat(65), '-lead', 'ok_id-1'],
    name: ['', ' x', 'x'.repeat(120), 'x'.repeat(121), 'a\u202Eb', 'Fine name'],
    providerId: ['Bad Provider', 'claude', 'codex-cli', '1abc', 'a'.repeat(33)],
    templateId: ['', '../t', 'vite-react', 'Vite', 'a'.repeat(65)],
    sessionId: [null, '', '../../etc/x', '8f2c6f0e-4c1b', 'a'.repeat(129)],
    createdAt: ['not a date', '2026-12-01', '2026-12-01T10:00:00+01:00', '2026-12-01T10:00:00Z'],
    updatedAt: ['2026-13-40T99:00:00.000Z', T],
    devices: [
      [],
      [{ ...device, label: 'x'.repeat(41) }],
      [{ ...device, width: 10_001 }],
      [{ ...device, id: 'Phone' }],
      [device, device],
      [device],
    ],
  };

  it.each(
    Object.entries(variants).flatMap(([key, values]) => values.map((v) => [key, v] as const)),
  )('%s = %j', (key, value) => {
    const candidate = { ...good, [key]: value } as core.ProjectManifest;
    const coreOk = core.validateManifest(candidate).ok;
    const contractOk = contracts.ProjectManifestSchema.safeParse(candidate).success;
    // Core may be stricter than the contract (a blank name), never looser.
    expect(!coreOk || contractOk).toBe(true);
  });

  it('refuses the review probe in core', () => {
    const result = core.createProjectManifest({
      id: '../../x',
      name: 'Probe',
      providerId: 'Bad Provider',
      templateId: '',
      now: 'not a date',
    });
    expect(result.ok).toBe(false);
  });
});

describe('the fixture project', () => {
  it('has the documented folder layout', () => {
    for (const segments of Object.values(core.PROJECT_LAYOUT)) {
      expect(existsSync(join(fixture('ledgerly'), ...segments)), segments.join('/')).toBe(true);
    }
  });

  it('reads, advances and still validates', async () => {
    const read = await readProjectManifest(fixture('ledgerly'));
    if (!read.ok) throw new Error(read.message);
    expect(read.manifest.stage).toBe('direction');
    const advanced = core.advanceStage(read.manifest, 'direction', '2026-12-03T09:00:00.000Z');
    if (!advanced.ok) throw new Error(advanced.error.message);
    expect(checkManifest(JSON.parse(JSON.stringify(advanced.manifest)))).toEqual(advanced);
  });

  it('reports a manifest from a newer build as newer, not as invalid', async () => {
    const read = await readProjectManifest(fixture('from-newer-build'));
    expect(read).toMatchObject({ ok: false, code: 'newer-version' });
  });

  it('reports a manifest with no version', async () => {
    const read = await readProjectManifest(fixture('no-version'));
    expect(read).toMatchObject({ ok: false, code: 'missing-version' });
  });
});

describe('readProjectManifest', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('reports a folder named project.json as unreadable with its errno', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    await mkdir(join(dir, 'project.json'));
    expect(await readProjectManifest(dir)).toMatchObject({
      ok: false,
      code: 'unreadable',
      errno: 'EISDIR',
    });
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'reports a file without read permission as unreadable',
    async () => {
      dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
      const file = join(dir, 'project.json');
      await writeFile(file, '{}');
      await chmod(file, 0o000);
      expect(await readProjectManifest(dir)).toMatchObject({
        ok: false,
        code: 'unreadable',
        errno: 'EACCES',
      });
      await chmod(file, 0o600);
    },
  );

  it.each(['EACCES', 'EPERM', 'EBUSY', 'EMFILE'])(
    'maps a read failing with %s to unreadable instead of throwing',
    async (errno) => {
      const readFile = () =>
        Promise.reject(Object.assign(new Error(`${errno}: denied`), { code: errno }));
      expect(await readProjectManifest('/projects/x', { readFile })).toMatchObject({
        ok: false,
        code: 'unreadable',
        errno,
      });
    },
  );

  it('maps a read failure without an errno', async () => {
    const readFile = () => Promise.reject(new Error('odd'));
    expect(await readProjectManifest('/projects/x', { readFile })).toMatchObject({
      ok: false,
      code: 'unreadable',
    });
  });

  it('reports a manifest over the size cap as too large', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    await writeFile(join(dir, 'project.json'), ' '.repeat(MANIFEST_MAX_BYTES + 1));
    expect(await readProjectManifest(dir)).toMatchObject({ ok: false, code: 'too-large' });
  });

  it('still reads a valid manifest padded to exactly the cap', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    const text = await readFile(join(fixture('ledgerly'), 'project.json'), 'utf8');
    const padded = text + ' '.repeat(MANIFEST_MAX_BYTES - Buffer.byteLength(text));
    await writeFile(join(dir, 'project.json'), padded);
    expect(await readProjectManifest(dir)).toMatchObject({ ok: true });
  });

  it('reads a manifest that starts with a byte order mark', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    const text = await readFile(join(fixture('ledgerly'), 'project.json'), 'utf8');
    await writeFile(join(dir, 'project.json'), `\uFEFF${text}`);
    expect(await readProjectManifest(dir)).toMatchObject({ ok: true });
  });

  it('reports a folder without project.json as missing', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    expect(await readProjectManifest(dir)).toMatchObject({ ok: false, code: 'missing' });
  });

  it('reports a folder that does not exist as missing', async () => {
    // Under a fresh private folder, not a fixed name in the shared temp folder.
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    expect(await readProjectManifest(join(dir, 'no-such-folder'))).toMatchObject({
      ok: false,
      code: 'missing',
    });
  });

  it('reports a file that is not JSON', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    await writeFile(join(dir, 'project.json'), '{ not json');
    expect(await readProjectManifest(dir)).toMatchObject({ ok: false, code: 'not-json' });
  });

  it('applies the core rules after the schema', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    const read = await readProjectManifest(fixture('ledgerly'));
    if (!read.ok) throw new Error(read.message);
    // Valid shape, but updated before it was created: only core can say so.
    const bad = { ...read.manifest, updatedAt: '2026-11-01T00:00:00.000Z' };
    await writeFile(join(dir, 'project.json'), JSON.stringify(bad));
    expect(await readProjectManifest(dir)).toMatchObject({ ok: false, code: 'invalid-timestamps' });
  });
});
