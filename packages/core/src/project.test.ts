import { describe, expect, it } from 'vitest';

import {
  advanceStage,
  createProjectManifest,
  DEFAULT_PROOF_DEVICES,
  PROJECT_MANIFEST_VERSION,
  PROJECT_STAGES,
  type ProjectManifest,
  projectFromManifest,
  type ProjectResult,
  renameProject,
  returnToStage,
  setProjectSession,
  validateManifest,
} from './index.ts';

const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-02T10:00:00.000Z';

function unwrap(result: ProjectResult): ProjectManifest {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}: ${result.error.message}`);
  return result.manifest;
}

function errorCode(result: ProjectResult): string {
  if (result.ok) throw new Error('expected an error');
  return result.error.code;
}

const base = (): ProjectManifest =>
  unwrap(
    createProjectManifest({
      id: 'p1',
      name: '  Ledgerly  ',
      providerId: 'claude',
      templateId: 'vite-react',
      now: T0,
    }),
  );

const atStage = (stage: ProjectManifest['stage']): ProjectManifest => ({ ...base(), stage });

describe('createProjectManifest', () => {
  it('starts at the first stage with no session, the default devices and a trimmed name', () => {
    expect(base()).toEqual({
      version: PROJECT_MANIFEST_VERSION,
      id: 'p1',
      name: 'Ledgerly',
      createdAt: T0,
      updatedAt: T0,
      stage: 'references',
      providerId: 'claude',
      sessionId: null,
      templateId: 'vite-react',
      devices: DEFAULT_PROOF_DEVICES,
    });
  });

  it.each([
    ['empty', '   '],
    ['too long', 'x'.repeat(121)],
    ['a control character', 'Line\nbreak'],
    ['a C1 next line', 'Line\u0085break'],
    ['a line separator', 'Line\u2028break'],
    ['a paragraph separator', 'Line\u2029break'],
    ['a right to left override', 'evil\u202Etxt.exe'],
    ['a left to right isolate', 'name\u2066x'],
    ['a left to right mark', 'name\u200Ex'],
    ['a right to left mark', 'name\u200Fx'],
    ['an Arabic letter mark', 'name\u061Cx'],
    ['a byte order mark', 'name\uFEFFx'],
    ['a zero width space', 'name\u200Bx'],
    ['a zero width joiner', 'name\u200Dx'],
    ['a word joiner', 'name\u2060x'],
    ['a lone high surrogate', 'name\uD83Dx'],
    ['a lone low surrogate', 'name\uDE00x'],
  ])('refuses a name with %s', (_label, name) => {
    const result = createProjectManifest({
      id: 'p1',
      name,
      providerId: 'claude',
      templateId: 't',
      now: T0,
    });
    expect(errorCode(result)).toBe('invalid-name');
  });

  it('accepts an emoji, which is a valid surrogate pair', () => {
    const manifest = unwrap(
      createProjectManifest({
        id: 'p1',
        name: 'Shop \u{1F6CD}',
        providerId: 'claude',
        templateId: 't',
        now: T0,
      }),
    );
    expect(manifest.name).toBe('Shop \u{1F6CD}');
  });

  it('keeps only the four device fields a caller passes', () => {
    const device = { id: 'a', label: 'A', width: 10, height: 10, color: 'red' };
    const manifest = unwrap(
      createProjectManifest({
        id: 'p1',
        name: 'Ok',
        providerId: 'claude',
        templateId: 't',
        now: T0,
        devices: [device],
      }),
    );
    expect(manifest.devices).toEqual([{ id: 'a', label: 'A', width: 10, height: 10 }]);
  });

  it('accepts a name of exactly the maximum length', () => {
    const name = 'x'.repeat(120);
    const manifest = unwrap(
      createProjectManifest({ id: 'p1', name, providerId: 'claude', templateId: 't', now: T0 }),
    );
    expect(manifest.name).toBe(name);
  });

  it.each([
    ['no devices', []],
    [
      'a duplicate id',
      [
        { id: 'a', label: 'A', width: 10, height: 10 },
        { id: 'a', label: 'B', width: 20, height: 20 },
      ],
    ],
    ['a zero width', [{ id: 'a', label: 'A', width: 0, height: 10 }]],
    ['a fractional height', [{ id: 'a', label: 'A', width: 10, height: 10.5 }]],
  ])('refuses %s', (_label, devices) => {
    const result = createProjectManifest({
      id: 'p1',
      name: 'Ok',
      providerId: 'claude',
      templateId: 't',
      now: T0,
      devices,
    });
    expect(errorCode(result)).toBe('invalid-devices');
  });
});

describe('createProjectManifest field rules', () => {
  it('refuses the review probe instead of returning a manifest the contract would reject', () => {
    const result = createProjectManifest({
      id: '../../x',
      name: 'Probe',
      providerId: 'Bad Provider',
      templateId: '',
      now: 'not a date',
    });
    expect(errorCode(result)).toBe('invalid-id');
  });

  const input = { id: 'p1', name: 'Ok', providerId: 'claude', templateId: 'vite-react', now: T0 };

  it.each([
    ['an id with a slash', { id: 'a/b' }, 'invalid-id'],
    ['an id over 64 characters', { id: 'a'.repeat(65) }, 'invalid-id'],
    ['a provider id with a space', { providerId: 'Bad Provider' }, 'invalid-provider'],
    ['an empty template id', { templateId: '' }, 'invalid-template'],
    ['a template id with dots', { templateId: '../t' }, 'invalid-template'],
    ['a clock that is not a date', { now: 'not a date' }, 'invalid-timestamps'],
    ['a clock with an offset', { now: '2026-12-01T10:00:00+01:00' }, 'invalid-timestamps'],
    ['February 30', { now: '2026-02-30T00:00:00Z' }, 'invalid-timestamps'],
    ['February 29 in a common year', { now: '2025-02-29T00:00:00Z' }, 'invalid-timestamps'],
    ['hour 24', { now: '2026-01-01T24:00:00Z' }, 'invalid-timestamps'],
    ['second 60', { now: '2026-01-01T10:00:60Z' }, 'invalid-timestamps'],
    [
      'a device label that is only spaces',
      { devices: [{ id: 'a', label: '   ', width: 1, height: 1 }] },
      'invalid-devices',
    ],
    [
      'a device label with a zero width space',
      { devices: [{ id: 'a', label: 'A\u200B', width: 1, height: 1 }] },
      'invalid-devices',
    ],
    [
      'a device label over 40 characters',
      { devices: [{ id: 'a', label: 'x'.repeat(41), width: 1, height: 1 }] },
      'invalid-devices',
    ],
    [
      'a device wider than 10000',
      { devices: [{ id: 'a', label: 'A', width: 10_001, height: 1 }] },
      'invalid-devices',
    ],
    [
      'a device id with capitals',
      { devices: [{ id: 'Phone', label: 'A', width: 1, height: 1 }] },
      'invalid-devices',
    ],
  ])('refuses %s', (_label, change, code) => {
    expect(errorCode(createProjectManifest({ ...input, ...change }))).toBe(code);
  });

  it('refuses an advance whose clock is before the creation', () => {
    expect(errorCode(advanceStage(base(), 'references', '2026-01-01T00:00:00.000Z'))).toBe(
      'invalid-timestamps',
    );
  });
});

describe('advanceStage', () => {
  it('walks every stage once, in order, and stops at the last', () => {
    let manifest = base();
    const visited = [manifest.stage];
    let result = advanceStage(manifest, manifest.stage, T1);
    while (result.ok) {
      manifest = result.manifest;
      visited.push(manifest.stage);
      result = advanceStage(manifest, manifest.stage, T1);
    }
    expect(errorCode(result)).toBe('last-stage');
    expect(visited).toEqual([...PROJECT_STAGES]);
    expect(manifest.updatedAt).toBe(T1);
  });

  it('refuses to advance from a stage the project is no longer at', () => {
    const moved = unwrap(advanceStage(base(), 'references', T1));
    // A second click that still thinks the project is at references must not skip direction.
    expect(errorCode(advanceStage(moved, 'references', T1))).toBe('stage-mismatch');
  });

  it('does not change the manifest it was given', () => {
    const manifest = base();
    advanceStage(manifest, 'references', T1);
    expect(manifest.stage).toBe('references');
  });
});

describe('returnToStage', () => {
  it('goes back to an earlier stage', () => {
    const back = unwrap(returnToStage(atStage('design'), 'direction', T1));
    expect(back.stage).toBe('direction');
    expect(back.updatedAt).toBe(T1);
  });

  it.each([
    ['the current stage', 'design'],
    ['a later stage', 'export'],
  ] as const)('refuses %s', (_label, target) => {
    expect(errorCode(returnToStage(atStage('design'), target, T1))).toBe('not-an-earlier-stage');
  });
});

describe('renameProject and setProjectSession', () => {
  it('renames with a trimmed name and bumps updatedAt', () => {
    const renamed = unwrap(renameProject(base(), ' Ledgerly 2 ', T1));
    expect(renamed.name).toBe('Ledgerly 2');
    expect(renamed.updatedAt).toBe(T1);
  });

  it('refuses an empty name', () => {
    expect(errorCode(renameProject(base(), '', T1))).toBe('invalid-name');
  });

  it('records and clears the session', () => {
    const withSession = unwrap(setProjectSession(base(), '8f2c6f0e-4c1b-4d7a', T1));
    expect(withSession.sessionId).toBe('8f2c6f0e-4c1b-4d7a');
    expect(unwrap(setProjectSession(withSession, null, T1)).sessionId).toBeNull();
  });

  it('refuses a session id that could name a path', () => {
    expect(errorCode(setProjectSession(base(), '../../etc/x', T1))).toBe('invalid-session');
  });
});

describe('validateManifest', () => {
  it('accepts a fresh manifest, and February 29 in a leap year', () => {
    expect(validateManifest(base()).ok).toBe(true);
    expect(validateManifest({ ...base(), updatedAt: '2028-02-29T23:59:59.999Z' }).ok).toBe(true);
  });

  it('rejects a device with an extra key, as the strict contract does', () => {
    const devices = [{ id: 'a', label: 'A', width: 1, height: 1, color: 'red' }];
    expect(errorCode(validateManifest({ ...base(), devices }))).toBe('invalid-devices');
  });

  it('rejects a manifest with an extra key', () => {
    expect(errorCode(validateManifest({ ...base(), extra: 1 }))).toBe('invalid-shape');
  });

  it.each([
    ['a number id that the id pattern would coerce', { id: 123 }],
    ['a number name', { name: 7 }],
    ['an array stage', { stage: ['design'] }],
    ['a number session id', { sessionId: 5 }],
    ['devices that are not an array', { devices: { length: 1 } }],
    ['a string device width', { devices: [{ id: 'a', label: 'A', width: '10', height: 10 }] }],
    ['version 2', { version: 2 }],
    ['a string version', { version: '1' }],
  ])('rejects untyped input with %s', (_label, change) => {
    const result = validateManifest({ ...base(), ...change });
    expect(result.ok).toBe(false);
  });

  it.each([null, undefined, 'project', 42, []])('rejects %j as not a manifest', (value) => {
    expect(errorCode(validateManifest(value))).toBe('invalid-shape');
  });

  it('rejects inherited enumerable keys on the manifest and on a device', () => {
    const withProto = Object.assign(Object.create({ injected: true }) as object, base());
    expect(errorCode(validateManifest(withProto))).toBe('invalid-shape');
    const device = Object.assign(Object.create({ color: 'red' }) as object, {
      id: 'a',
      label: 'A',
      width: 1,
      height: 1,
    });
    expect(errorCode(validateManifest({ ...base(), devices: [device] }))).toBe('invalid-devices');
  });

  it.each([
    ['a name with outer spaces', { name: ' Ledgerly' }, 'invalid-name'],
    [
      'an update before the creation',
      { updatedAt: '2026-11-30T10:00:00.000Z' },
      'invalid-timestamps',
    ],
    ['a timestamp that is not a date', { createdAt: 'yesterday' }, 'invalid-timestamps'],
    ['no devices', { devices: [] }, 'invalid-devices'],
  ] as const)('rejects %s', (_label, change, code) => {
    expect(errorCode(validateManifest({ ...base(), ...change }))).toBe(code);
  });
});

describe('projectFromManifest', () => {
  it('keeps the recent list fields and adds the folder', () => {
    expect(projectFromManifest(base(), '/Users/me/Projects/ledgerly')).toEqual({
      id: 'p1',
      name: 'Ledgerly',
      rootPath: '/Users/me/Projects/ledgerly',
      stage: 'references',
      createdAt: T0,
      updatedAt: T0,
    });
  });
});
