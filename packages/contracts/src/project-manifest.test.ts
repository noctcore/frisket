import { describe, expect, it } from 'vitest';

import {
  type ManifestParseResult,
  parseProjectManifest,
  PROJECT_MANIFEST_VERSION,
  type ProjectManifest,
  ProjectManifestSchema,
} from './index.ts';

const manifest: ProjectManifest = {
  version: 1,
  id: 'ledgerly-01',
  name: 'Ledgerly',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
  stage: 'direction',
  providerId: 'claude',
  sessionId: null,
  templateId: 'vite-react',
  devices: [{ id: 'mobile', label: 'Mobile', width: 390, height: 844 }],
};

function errorOf(result: ManifestParseResult) {
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

describe('parseProjectManifest', () => {
  it('round trips a manifest through JSON and the schema', () => {
    const result = parseProjectManifest(JSON.parse(JSON.stringify(manifest)));
    expect(result).toEqual({ ok: true, manifest });
  });

  it('rejects a manifest with no version with a typed error', () => {
    const rest: Partial<ProjectManifest> = { ...manifest };
    delete rest.version;
    expect(errorOf(parseProjectManifest(rest))).toEqual({
      code: 'missing-version',
      message: 'project.json has no version',
      supportedVersion: PROJECT_MANIFEST_VERSION,
    });
  });

  it('rejects a newer version before looking at the shape', () => {
    // A newer build may have renamed every field; the error must still say "newer".
    const error = errorOf(parseProjectManifest({ version: PROJECT_MANIFEST_VERSION + 1 }));
    expect(error.code).toBe('newer-version');
    expect(error.foundVersion).toBe(PROJECT_MANIFEST_VERSION + 1);
    expect(error.supportedVersion).toBe(PROJECT_MANIFEST_VERSION);
  });

  it.each([
    ['a string', '1'],
    ['zero', 0],
    ['a fraction', 1.5],
    ['null', null],
  ])('rejects a version that is %s', (_label, version) => {
    expect(errorOf(parseProjectManifest({ ...manifest, version })).code).toBe('invalid-version');
  });

  it.each([
    ['an array', []],
    ['null', null],
    ['a number', 3],
  ])('rejects %s as not an object', (_label, raw) => {
    expect(errorOf(parseProjectManifest(raw)).code).toBe('not-an-object');
  });

  it('accepts a UUID session id', () => {
    const withSession = { ...manifest, sessionId: '8f2c6f0e-4c1b-4d7a-9a51-1f0b9e7d2c11' };
    expect(parseProjectManifest(withSession).ok).toBe(true);
  });

  it('names an unknown key instead of dropping it', () => {
    const error = errorOf(parseProjectManifest({ ...manifest, colour: 'pink' }));
    expect(error.code).toBe('invalid-manifest');
    expect(error.message).toMatch(/colour/);
  });

  it('names the failing field for a bad shape at the current version', () => {
    const error = errorOf(parseProjectManifest({ ...manifest, stage: 'shipping' }));
    expect(error.code).toBe('invalid-manifest');
    expect(error.message).toMatch(/^stage:/);
  });

  it.each([
    ['an id with a slash', { id: '../escape' }],
    ['a timestamp without a time', { createdAt: '2026-12-01' }],
    ['no devices', { devices: [] }],
    ['an empty session id', { sessionId: '' }],
    ['a session id that names a path', { sessionId: '../../etc/x' }],
    ['a session id over 128 characters', { sessionId: 'a'.repeat(129) }],
    ['an empty template id', { templateId: '' }],
    ['a template id that names a path', { templateId: '../../etc/x' }],
    ['a template id over 64 characters', { templateId: 'a'.repeat(65) }],
    [
      'a device label over 40 characters',
      { devices: [{ id: 'a', label: 'x'.repeat(41), width: 1, height: 1 }] },
    ],
    ['an unknown key', { colour: 'pink' }],
    ['an unknown device key', { devices: [{ id: 'a', label: 'A', width: 1, height: 1, dpr: 2 }] }],
  ])('rejects %s', (_label, change) => {
    expect(ProjectManifestSchema.safeParse({ ...manifest, ...change }).success).toBe(false);
  });
});
