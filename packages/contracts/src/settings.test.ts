import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS,
  METHODS,
  SETTINGS_VERSION,
  SettingsPatchSchema,
  SettingsSchema,
} from './index.ts';
import { WIRE_SAMPLES } from './samples.ts';

const GRANT = '9a7e4c2b-1d3f-4b5a-8c6e-0f2d4b6a8c1e';

describe('SettingsSchema', () => {
  it('accepts the defaults, which keep the API key off and follow the system theme', () => {
    expect(SettingsSchema.parse(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      version: SETTINGS_VERSION,
      allowApiKey: false,
      theme: 'system',
      permissionMode: 'ask-before-shell',
      proposalMode: 'propose-first',
    });
  });

  it.each([
    ['a relative projects folder', { projectsFolder: 'Projects' }],
    ['a relative claude path', { claudePath: './claude' }],
    ['another version', { version: SETTINGS_VERSION + 1 }],
    ['an unknown theme', { theme: 'sepia' }],
    ['an unknown permission mode', { permissionMode: 'yolo' }],
    ['an unknown proposal mode', { proposalMode: 'later' }],
    ['an empty model', { defaultModel: '' }],
  ])('rejects %s', (_label, change) => {
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...change }).success).toBe(false);
  });

  it('accepts Windows drive and UNC paths', () => {
    for (const path of ['C:\\Users\\me\\Frisket', '\\\\nas\\share\\Frisket', 'D:/work']) {
      expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, projectsFolder: path }).success).toBe(
        true,
      );
    }
  });
});

describe('SettingsPatchSchema', () => {
  it('accepts a partial patch and null to clear', () => {
    expect(SettingsPatchSchema.parse({ theme: 'dark', claudePath: null })).toEqual({
      theme: 'dark',
      claudePath: null,
    });
    expect(SettingsPatchSchema.parse({})).toEqual({});
  });

  it('takes grants for the projects folder and the claude path', () => {
    const patch = { projectsFolder: { grantId: GRANT }, claudePath: { grantId: GRANT } };
    expect(SettingsPatchSchema.parse(patch)).toEqual(patch);
  });

  it.each([
    ['an unknown field', { colour: 'pink' }],
    ['the version', { version: 1 }],
    ['a bad value', { allowApiKey: 'yes' }],
    ['a projects folder path instead of a grant', { projectsFolder: '/Users/me/Frisket' }],
    ['a claude path instead of a grant', { claudePath: '/usr/local/bin/claude' }],
    ['a grant with a path', { claudePath: { grantId: GRANT, path: '/bin/sh' } }],
  ])('refuses %s', (_label, patch) => {
    expect(SettingsPatchSchema.safeParse(patch).success).toBe(false);
  });

  it('is the params of settings.update', () => {
    const sample = WIRE_SAMPLES.requests.find((request) => request.method === 'settings.update');
    expect(METHODS['settings.update'].params.parse(sample?.params)).toEqual({
      theme: 'dark',
      claudePath: null,
    });
  });
});

describe('settings.get', () => {
  it('validates the sample response against its result schema', () => {
    const sample = WIRE_SAMPLES.outbound.find(
      (message) => message.kind === 'response' && message.id === 'r5',
    );
    const result = sample?.kind === 'response' ? sample.result : undefined;
    expect(METHODS['settings.get'].result.parse(result).settings.projectsFolder).toBe(
      'C:\\Users\\me\\Frisket',
    );
  });
});
