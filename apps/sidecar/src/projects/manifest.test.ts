import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as contracts from '@frisket/contracts';
import * as core from '@frisket/core';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';

import { checkManifest, readProjectManifest } from './manifest.ts';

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

  it('reports a folder without project.json as missing', async () => {
    dir = await mkdtemp(join(tmpdir(), 'frisket-manifest-'));
    expect(await readProjectManifest(dir)).toMatchObject({ ok: false, code: 'missing' });
  });

  it('reports a folder that does not exist as missing', async () => {
    expect(await readProjectManifest(join(tmpdir(), 'frisket-no-such-folder-x9'))).toMatchObject({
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
