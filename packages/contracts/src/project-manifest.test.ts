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
  ])('rejects %s', (_label, change) => {
    expect(ProjectManifestSchema.safeParse({ ...manifest, ...change }).success).toBe(false);
  });
});
