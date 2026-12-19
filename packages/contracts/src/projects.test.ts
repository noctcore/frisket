import { describe, expect, it } from 'vitest';

import {
  ProjectEntrySchema,
  ProjectFilePathSchema,
  ProjectsCreateParamsSchema,
  ProjectsRenameParamsSchema,
  WireErrorSchema,
} from './index.ts';

const accepts = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

const GRANT = '9a7e4c2b-1d3f-4b5a-8c6e-0f2d4b6a8c1e';

describe('projects.create params', () => {
  it.each([
    ['a default location', { name: 'Ledgerly', templateId: 'landing' }],
    ['an explicit default', { name: 'A', templateId: 'landing', location: { kind: 'default' } }],
    [
      'a picked folder grant',
      { name: 'A', templateId: 'landing', location: { kind: 'picked', grantId: GRANT } },
    ],
  ])('accepts %s', (_label, params) => {
    expect(accepts(ProjectsCreateParamsSchema, params)).toBe(true);
  });

  it.each([
    ['an empty name', { name: '', templateId: 'landing' }],
    ['a 201 character name', { name: 'n'.repeat(201), templateId: 'landing' }],
    ['a template id with a separator', { name: 'A', templateId: 'a/b' }],
    ['an uppercase template id', { name: 'A', templateId: 'Landing' }],
    [
      'a picked path instead of a grant',
      { name: 'A', templateId: 'landing', location: { kind: 'picked', path: '/srv/a' } },
    ],
    [
      'a picked path next to a grant',
      {
        name: 'A',
        templateId: 'landing',
        location: { kind: 'picked', grantId: GRANT, path: '/srv/a' },
      },
    ],
    [
      'a grant id that is not a uuid',
      { name: 'A', templateId: 'landing', location: { kind: 'picked', grantId: 'g1' } },
    ],
    [
      'a path on a default location',
      { name: 'A', templateId: 'landing', location: { kind: 'default', path: '/srv/a' } },
    ],
    [
      'an unknown location kind',
      { name: 'A', templateId: 'landing', location: { kind: 'trusted' } },
    ],
    ['an extra key', { name: 'A', templateId: 'landing', root: '/srv/a' }],
  ])('refuses %s', (_label, params) => {
    expect(accepts(ProjectsCreateParamsSchema, params)).toBe(false);
  });
});

describe('projects.rename params', () => {
  it('needs a valid project id and a name', () => {
    expect(accepts(ProjectsRenameParamsSchema, { projectId: 'p1', name: 'B' })).toBe(true);
    expect(accepts(ProjectsRenameParamsSchema, { projectId: '../p1', name: 'B' })).toBe(false);
    expect(accepts(ProjectsRenameParamsSchema, { projectId: 'p1', name: '' })).toBe(false);
  });
});

describe('a project list entry', () => {
  const available = {
    status: 'available',
    id: 'p1',
    name: 'Ledgerly',
    rootPath: 'C:\\Users\\me\\Frisket\\ledgerly',
    stage: 'references',
    createdAt: '2026-12-03T09:00:00.000Z',
    updatedAt: '2026-12-03T09:00:00.000Z',
    lastOpenedAt: '2026-12-03T09:00:00.000Z',
  };
  const unavailable = {
    status: 'unavailable',
    id: 'p2',
    name: 'Gone',
    rootPath: '\\\\nas\\share\\Frisket\\gone',
    lastOpenedAt: '2026-12-03T09:00:00.000Z',
    reason: 'folder-missing',
    message: 'The project folder is gone or was moved.',
  };

  it('is either available or unavailable with a reason', () => {
    expect(accepts(ProjectEntrySchema, available)).toBe(true);
    expect(accepts(ProjectEntrySchema, unavailable)).toBe(true);
    expect(accepts(ProjectEntrySchema, { ...unavailable, reason: 'deleted' })).toBe(false);
    expect(accepts(ProjectEntrySchema, { ...available, status: 'unavailable' })).toBe(false);
    expect(accepts(ProjectEntrySchema, { ...available, rootPath: 'ledgerly' })).toBe(false);
  });
});

describe('the project-error wire code', () => {
  it('carries a known project code', () => {
    const error = { code: 'project-error', message: 'x', projectCode: 'folder-missing' };
    expect(accepts(WireErrorSchema, error)).toBe(true);
    expect(accepts(WireErrorSchema, { ...error, projectCode: 'gone' })).toBe(false);
  });
});

describe('projects.readFile path', () => {
  it('accepts a relative path inside the project', () => {
    expect(accepts(ProjectFilePathSchema, 'app/src/App.tsx')).toBe(true);
  });

  it('refuses every path that could leave the project or reach a hidden file', () => {
    const refused = [
      '',
      '/etc/passwd',
      'C:\\Windows',
      'app\\src\\App.tsx',
      '../outside',
      'app/../../outside',
      './app/src/App.tsx',
      'app//src',
      'app/src/',
      '.git/config',
      'app/.env',
      '.frisket/state.json',
      'app/\u0000x',
      'a'.repeat(513),
    ].filter((path) => accepts(ProjectFilePathSchema, path));
    expect(refused).toEqual([]);
  });
});
