import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SETTINGS,
  METHODS,
  SETTINGS_VERSION,
  SettingsPatchSchema,
  SettingsSchema,
} from './index.ts';
import { WIRE_SAMPLES } from './samples.ts';

describe('SettingsSchema', () => {
  it('accepts the defaults, which keep the API key off and follow the system theme', () => {
    expect(SettingsSchema.parse(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS).toMatchObject({
      version: SETTINGS_VERSION,
      allowApiKey: false,
      theme: 'system',
      permissionMode: 'ask-before-shell',
    });
  });

  it.each([
    ['a relative projects folder', { projectsFolder: 'Projects' }],
    ['a relative claude path', { claudePath: './claude' }],
    ['another version', { version: SETTINGS_VERSION + 1 }],
    ['an unknown theme', { theme: 'sepia' }],
    ['an unknown permission mode', { permissionMode: 'yolo' }],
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

  it.each([
    ['an unknown field', { colour: 'pink' }],
    ['the version', { version: 1 }],
    ['a bad value', { allowApiKey: 'yes' }],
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
