import { SETTINGS_VERSION } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { migrateSettings, SETTINGS_MIGRATIONS } from './migrations.ts';

describe('migrateSettings', () => {
  const steps = {
    1: (raw: Readonly<Record<string, unknown>>) => ({ ...raw, version: 2, a: 1 }),
    2: (raw: Readonly<Record<string, unknown>>) => ({ ...raw, version: 3, b: 2 }),
  };

  it('runs every step in order up to the target', () => {
    expect(migrateSettings({ version: 1 }, 1, 3, steps)).toEqual({
      ok: true,
      raw: { version: 3, a: 1, b: 2 },
      migratedFrom: 1,
    });
  });

  it('returns a file at the target unchanged', () => {
    expect(migrateSettings({ version: 3, x: true }, 3, 3, steps)).toEqual({
      ok: true,
      raw: { version: 3, x: true },
      migratedFrom: null,
    });
  });

  it('fails on a missing step', () => {
    expect(migrateSettings({ version: 1 }, 1, 3, { 1: steps[1] })).toMatchObject({ ok: false });
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a number', 2],
  ])('fails instead of throwing when a step returns %s', (_label, value) => {
    const result = migrateSettings({ version: 1 }, 1, 2, { 1: () => value as never });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toMatch(/did not return an object/);
  });

  it('fails on a step that does not set the next version', () => {
    const result = migrateSettings({ version: 1 }, 1, 2, { 1: (raw) => ({ ...raw }) });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toMatch(/did not set/);
  });

  it('has exactly one step for every version below the current one', () => {
    const expected = Array.from({ length: SETTINGS_VERSION - 1 }, (_, index) => String(index + 1));
    expect(Object.keys(SETTINGS_MIGRATIONS)).toEqual(expected);
  });
});
