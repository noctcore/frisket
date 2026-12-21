import {
  constants,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_SETTINGS, type Settings, SettingsSchema } from '@frisket/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { SettingsMigrations } from './migrations.ts';
import {
  SETTINGS_FILE,
  SETTINGS_FORMAT,
  type SettingsFormat,
  SettingsFileBlockedError,
  type SettingsFs,
  SETTINGS_MAX_BYTES,
  SettingsStore,
} from './settings-store.ts';
import { readBounded } from '../fs/bounded-read.ts';

const FIXTURE_V1 = fileURLToPath(new URL('../fixtures/settings/settings-v1.json', import.meta.url));
const FIXTURE_V2 = fileURLToPath(new URL('../fixtures/settings/settings-v2.json', import.meta.url));
const FIXTURE_V3 = fileURLToPath(new URL('../fixtures/settings/settings-v3.json', import.meta.url));
const CLOCK = new Date('2026-12-03T09:15:30.123Z');

let dir: string;
let path: string;
let logs: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'frisket-settings-'));
  path = join(dir, SETTINGS_FILE);
  logs = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function store<S extends { readonly version: number } = Settings>(
  format: SettingsFormat<S> = SETTINGS_FORMAT as unknown as SettingsFormat<S>,
  options: { fs?: SettingsFs; now?: () => Date } = {},
): SettingsStore<S> {
  return new SettingsStore<S>({
    path,
    format,
    log: (message) => logs.push(message),
    now: options.now ?? (() => CLOCK),
    ...(options.fs === undefined ? {} : { fs: options.fs }),
  });
}

const errno = (code: string): Error => Object.assign(new Error(`${code}: busy`), { code });

/** Real file operations, with a rename that fails while `failing` returns an errno. */
function flakyFs(failing: () => string | null): SettingsFs & { renames: number } {
  const fs = {
    renames: 0,
    read: readBounded,
    rename: async (from: string, to: string) => {
      fs.renames += 1;
      const code = failing();
      if (code !== null) throw errno(code);
      await rename(from, to);
    },
    copyFileExclusive: (from: string, to: string) => copyFile(from, to, constants.COPYFILE_EXCL),
    remove: (file: string) => rm(file, { force: true }),
  };
  return fs;
}

/** Real file operations, with a backup copy that fails while `failing` returns an errno. */
function flakyCopyFs(failing: () => string | null): SettingsFs & { copies: number } {
  const fs = {
    copies: 0,
    read: readBounded,
    rename,
    copyFileExclusive: async (from: string, to: string) => {
      fs.copies += 1;
      const code = failing();
      if (code !== null) throw errno(code);
      await copyFile(from, to, constants.COPYFILE_EXCL);
    },
    remove: (file: string) => rm(file, { force: true }),
  };
  return fs;
}

async function loaded(): Promise<SettingsStore> {
  const settings = store();
  await settings.load();
  return settings;
}

const files = async (): Promise<string[]> => (await readdir(dir)).sort();
const readJson = async (file: string): Promise<unknown> =>
  JSON.parse(await readFile(join(dir, file), 'utf8'));

describe('a fresh install', () => {
  it('starts on the defaults and writes nothing until a change', async () => {
    const settings = await loaded();
    expect(settings.current()).toEqual(DEFAULT_SETTINGS);
    expect(settings.recovery()).toBeNull();
    expect(await files()).toEqual([]);
  });
});

describe('update', () => {
  it('survives a restart', async () => {
    const first = await loaded();
    const updated = await first.update({ theme: 'dark', projectsFolder: '/Users/me/Frisket' });
    expect(updated).toMatchObject({ theme: 'dark', projectsFolder: '/Users/me/Frisket' });

    const second = await loaded();
    expect(second.current()).toEqual(updated);
    expect(SettingsSchema.parse(await readJson(SETTINGS_FILE))).toEqual(updated);
  });

  it('changes only the fields in the patch and clears with null', async () => {
    const settings = await loaded();
    await settings.update({ claudePath: '/opt/claude', defaultModel: 'opus' });
    const next = await settings.update({ claudePath: null, theme: undefined });
    expect(next).toEqual({ ...DEFAULT_SETTINGS, defaultModel: 'opus', claudePath: null });
  });

  it('applies concurrent updates one after another without losing either', async () => {
    const settings = await loaded();
    await Promise.all([
      settings.update({ theme: 'light' }),
      settings.update({ allowApiKey: true }),
      settings.update({ defaultModel: 'haiku' }),
    ]);
    expect(await readJson(SETTINGS_FILE)).toMatchObject({
      theme: 'light',
      allowApiKey: true,
      defaultModel: 'haiku',
    });
  });

  it('refuses an invalid value and leaves the file and the settings as they were', async () => {
    const settings = await loaded();
    await settings.update({ theme: 'dark' });
    const before = await readFile(path, 'utf8');
    await expect(settings.update({ projectsFolder: 'relative/path' })).rejects.toThrow();
    expect(await readFile(path, 'utf8')).toBe(before);
    expect(settings.current().projectsFolder).toBeNull();
    // A failed update does not block the ones after it.
    await expect(settings.update({ theme: 'light' })).resolves.toMatchObject({ theme: 'light' });
  });

  it('leaves no temp file behind', async () => {
    const settings = await loaded();
    await settings.update({ theme: 'dark' });
    await settings.update({ theme: 'light' });
    expect(await files()).toEqual([SETTINGS_FILE]);
  });
});

describe('an unusable settings file', () => {
  const backup = (reason: string): string =>
    `${SETTINGS_FILE}.${reason}-2026-12-03T09-15-30-123Z.bak`;

  it.each([
    ['not JSON', '{ "version": 1, "theme": ', 'not-json'],
    ['not an object', '[1, 2]', 'invalid'],
    ['without a version', '{ "theme": "dark" }', 'invalid'],
    ['with a bad value', JSON.stringify({ ...DEFAULT_SETTINGS, theme: 'sepia' }), 'invalid'],
    ['with an unknown key', JSON.stringify({ ...DEFAULT_SETTINGS, colour: 'pink' }), 'invalid'],
    ['from a newer build', JSON.stringify({ ...DEFAULT_SETTINGS, version: 99 }), 'newer-version'],
  ])(
    '%s falls back to the defaults and is backed up byte for byte',
    async (_label, text, reason) => {
      await writeFile(path, text);
      const settings = await loaded();

      expect(settings.current()).toEqual(DEFAULT_SETTINGS);
      expect(settings.recovery()).toMatchObject({ reason, backupPath: join(dir, backup(reason)) });
      expect(await files()).toEqual([backup(reason)]);
      expect(await readFile(join(dir, backup(reason)), 'utf8')).toBe(text);

      // The next change writes a good file next to the backup.
      await settings.update({ theme: 'dark' });
      expect(await files()).toEqual([backup(reason), SETTINGS_FILE].sort());
    },
  );

  it('that cannot be read at all (a folder in its place) also falls back', async () => {
    await mkdir(path);
    const settings = await loaded();
    expect(settings.current()).toEqual(DEFAULT_SETTINGS);
    expect(settings.recovery()?.reason).toBe('unreadable');
    expect(await files()).toEqual([backup('unreadable')]);
    // The recovery reaches the UI: the errno only, never the absolute path.
    const message = settings.recovery()?.message ?? '';
    expect(message).toMatch(/^the settings file cannot be read \(E[A-Z]+\)$/);
    expect(message).not.toContain(dir);
    expect(logs.join('\n')).toContain(path);
  });
});

describe('a bad file that cannot be moved aside', () => {
  const BAD = '{ not json';

  it.each(['EPERM', 'EACCES', 'EBUSY'])('retries a rename failing with %s', async (code) => {
    await writeFile(path, BAD);
    let failures = 2;
    const fs = flakyFs(() => (failures-- > 0 ? code : null));
    const settings = store(SETTINGS_FORMAT, { fs });
    await settings.load();
    expect(fs.renames).toBe(3);
    expect(settings.recovery()?.backupPath).not.toBeNull();
    expect(await files()).toEqual([`${SETTINGS_FILE}.not-json-2026-12-03T09-15-30-123Z.bak`]);
  });

  it('refuses every update while the bad file is still in place, leaving it untouched', async () => {
    await writeFile(path, BAD);
    const fs = flakyFs(() => 'EPERM');
    const settings = store(SETTINGS_FORMAT, { fs });
    await settings.load();
    expect(settings.recovery()).toMatchObject({ reason: 'not-json', backupPath: null });
    expect(settings.current()).toEqual(DEFAULT_SETTINGS);

    await expect(settings.update({ theme: 'dark' })).rejects.toBeInstanceOf(
      SettingsFileBlockedError,
    );
    expect(await readFile(path, 'utf8')).toBe(BAD);
    expect(await files()).toEqual([SETTINGS_FILE]);
  });

  it('backs the file up and saves once the lock is gone', async () => {
    await writeFile(path, BAD);
    let locked = true;
    const fs = flakyFs(() => (locked ? 'EBUSY' : null));
    const settings = store(SETTINGS_FORMAT, { fs });
    await settings.load();
    await expect(settings.update({ theme: 'dark' })).rejects.toThrow(SettingsFileBlockedError);

    locked = false;
    await expect(settings.update({ theme: 'dark' })).resolves.toMatchObject({ theme: 'dark' });
    const backup = `${SETTINGS_FILE}.not-json-2026-12-03T09-15-30-123Z.bak`;
    expect(await readFile(join(dir, backup), 'utf8')).toBe(BAD);
    expect(settings.recovery()?.backupPath).toBe(join(dir, backup));
    expect(await readJson(SETTINGS_FILE)).toMatchObject({ theme: 'dark' });
  });

  it('unblocks when the person moved the bad file away', async () => {
    await writeFile(path, BAD);
    let present = true;
    // Locked while it is there; once it is gone the real rename reports ENOENT.
    const fs = flakyFs(() => (present ? 'EPERM' : null));
    const settings = store(SETTINGS_FORMAT, { fs });
    await settings.load();
    await expect(settings.update({ theme: 'dark' })).rejects.toThrow(SettingsFileBlockedError);

    await rm(path);
    present = false;
    await expect(settings.update({ theme: 'dark' })).resolves.toMatchObject({ theme: 'dark' });
    expect(await readJson(SETTINGS_FILE)).toMatchObject({ theme: 'dark' });
  });

  it('does not retry an error that is not a lock', async () => {
    await writeFile(path, BAD);
    const fs = flakyFs(() => 'EXDEV');
    await store(SETTINGS_FORMAT, { fs }).load();
    expect(fs.renames).toBe(1);
  });
});

describe('reading the settings file', () => {
  it('retries a read that fails with a Windows lock error', async () => {
    await writeFile(path, await readFile(FIXTURE_V1));
    let failures = 2;
    let reads = 0;
    const fs: SettingsFs = {
      read: (file, max) => {
        reads += 1;
        return failures-- > 0 ? Promise.reject(errno('EBUSY')) : readBounded(file, max);
      },
      rename,
      copyFileExclusive: (from, to) => copyFile(from, to, constants.COPYFILE_EXCL),
      remove: (file) => rm(file, { force: true }),
    };
    const settings = store(SETTINGS_FORMAT, { fs });
    await settings.load();
    expect(reads).toBe(3);
    expect(settings.recovery()).toBeNull();
    expect(settings.current()).toMatchObject({ theme: 'dark' });
  });
});

describe('a settings file over the size cap', () => {
  it('falls back to the defaults and is backed up', async () => {
    await writeFile(path, ' '.repeat(SETTINGS_MAX_BYTES + 1));
    const settings = await loaded();
    expect(settings.recovery()).toMatchObject({ reason: 'unreadable' });
    expect(settings.recovery()?.message).toMatch(/larger than/);
    expect(settings.current()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('the shipped format', () => {
  it('reads a file that starts with a byte order mark', async () => {
    await writeFile(path, `\uFEFF${await readFile(FIXTURE_V1, 'utf8')}`);
    const settings = await loaded();
    expect(settings.recovery()).toBeNull();
    expect(settings.current()).toMatchObject({ theme: 'dark' });
  });

  it('migrates the version 1 fixture to onboarded and keeps the old file', async () => {
    const original = await readFile(FIXTURE_V1, 'utf8');
    await writeFile(path, original);
    const settings = await loaded();
    expect(settings.current()).toMatchObject({
      version: 3,
      theme: 'dark',
      onboarded: true,
      onboardingStep: 'check-mac',
      proposalMode: 'propose-first',
    });
    expect(settings.recovery()).toBeNull();
    const backup = `${SETTINGS_FILE}.v1-2026-12-03T09-15-30-123Z.bak`;
    expect(await readFile(join(dir, backup), 'utf8')).toBe(original);
  });

  it('migrates a version 1 file without a projects folder to not onboarded', async () => {
    const raw = JSON.parse(await readFile(FIXTURE_V1, 'utf8')) as Record<string, unknown>;
    await writeFile(path, JSON.stringify({ ...raw, projectsFolder: null }));
    const settings = await loaded();
    expect(settings.current()).toMatchObject({ onboarded: false, projectsFolder: null });
  });

  it('migrates the version 2 fixture to propose first and keeps the old file', async () => {
    const original = await readFile(FIXTURE_V2, 'utf8');
    await writeFile(path, original);
    const settings = await loaded();
    expect(settings.current()).toEqual({
      ...(JSON.parse(original) as object),
      version: 3,
      proposalMode: 'propose-first',
    });
    expect(settings.recovery()).toBeNull();
    const backup = `${SETTINGS_FILE}.v2-2026-12-03T09-15-30-123Z.bak`;
    expect(await readFile(join(dir, backup), 'utf8')).toBe(original);
  });

  it('loads the version 3 fixture unchanged and without a backup', async () => {
    await writeFile(path, await readFile(FIXTURE_V3));
    const settings = await loaded();
    expect(settings.current()).toEqual(SettingsSchema.parse(await readJson(SETTINGS_FILE)));
    expect(settings.current()).toMatchObject({
      theme: 'dark',
      permissionMode: 'always-ask',
      proposalMode: 'apply-directly',
    });
    expect(settings.recovery()).toBeNull();
    expect(await files()).toEqual([SETTINGS_FILE]);
  });
});

describe('the permission mode', () => {
  // Adding `dont-ask` reads every older file as it is (no version bump): a saved choice stays.
  it('keeps every saved choice, and a version 1 or 2 file keeps its choice through the migration', async () => {
    const kept: string[] = [];
    for (const mode of ['always-ask', 'ask-before-shell', 'trust-project', 'dont-ask']) {
      const raw = JSON.parse(await readFile(FIXTURE_V3, 'utf8')) as Record<string, unknown>;
      await writeFile(path, JSON.stringify({ ...raw, permissionMode: mode }));
      const settings = await loaded();
      if (settings.recovery() !== null || settings.current().permissionMode !== mode) {
        kept.push(mode);
      }
    }
    expect(kept).toEqual([]);
    for (const fixture of [FIXTURE_V1, FIXTURE_V2]) {
      await writeFile(path, await readFile(fixture));
      expect((await loaded()).current().permissionMode).toBe('always-ask');
    }
  });
});

describe('a version bump', () => {
  // A stand-in for the next format: version 3 renames `theme` to `appearance`.
  const V3Schema = SettingsSchema.omit({ version: true, theme: true }).extend({
    version: z.literal(3),
    appearance: SettingsSchema.shape.theme,
  });
  type V3 = z.infer<typeof V3Schema>;
  const { theme, ...rest } = DEFAULT_SETTINGS;
  const v3Defaults: V3 = { ...rest, version: 3, appearance: theme };

  const format = (migrations: SettingsMigrations): SettingsFormat<V3> => ({
    version: 3,
    schema: V3Schema,
    defaults: v3Defaults,
    migrations,
  });

  const renameTheme: SettingsMigrations = {
    2: (raw) => {
      const { theme: old, ...others } = raw;
      // The real step to 3 also adds the proposal mode, which the stand-in keeps.
      return { ...others, version: 3, appearance: old, proposalMode: 'propose-first' };
    },
  };

  it('migrates the version 2 fixture, writes version 3 and keeps the old file', async () => {
    const original = await readFile(FIXTURE_V2, 'utf8');
    await writeFile(path, original);
    const settings = store(format(renameTheme));
    await settings.load();

    expect(settings.current()).toMatchObject({
      version: 3,
      appearance: 'dark',
      allowApiKey: true,
      projectsFolder: '/Users/me/Frisket',
    });
    expect(settings.current()).not.toHaveProperty('theme');
    expect(settings.recovery()).toBeNull();
    expect(await readJson(SETTINGS_FILE)).toEqual(settings.current());
    const backup = `${SETTINGS_FILE}.v2-2026-12-03T09-15-30-123Z.bak`;
    expect(await readFile(join(dir, backup), 'utf8')).toBe(original);
  });

  it('keeps the backup of an earlier migration from the same version', async () => {
    const original = await readFile(FIXTURE_V2, 'utf8');
    for (const iso of ['2026-12-03T09:00:00.000Z', '2026-12-04T09:00:00.000Z']) {
      await writeFile(path, original);
      await store(format(renameTheme), { now: () => new Date(iso) }).load();
    }
    expect((await files()).filter((name) => name.includes('.v2-'))).toHaveLength(2);
  });

  it('does not write the new version when the backup copy fails', async () => {
    const original = await readFile(FIXTURE_V2, 'utf8');
    await writeFile(path, original);
    const settings = store(format(renameTheme), { fs: flakyCopyFs(() => 'ENOSPC') });
    await settings.load();
    expect(settings.current()).toMatchObject({ version: 3, appearance: 'dark' });
    expect(await readFile(path, 'utf8')).toBe(original);
    expect(await files()).toEqual([SETTINGS_FILE]);
  });

  it('refuses an update after a failed copy and keeps the old version bytes', async () => {
    const original = await readFile(FIXTURE_V2, 'utf8');
    await writeFile(path, original);
    const settings = store(format(renameTheme), { fs: flakyCopyFs(() => 'EBUSY') });
    await settings.load();
    await expect(settings.update({ defaultModel: 'opus' })).rejects.toBeInstanceOf(
      SettingsFileBlockedError,
    );
    expect(await readFile(path, 'utf8')).toBe(original);
    expect(await files()).toEqual([SETTINGS_FILE]);
  });

  it('retries the copy on a lock, then backs up and saves once it works', async () => {
    const original = await readFile(FIXTURE_V2, 'utf8');
    await writeFile(path, original);
    let locked = true;
    let transient = 2;
    const fs = flakyCopyFs(() => (locked ? 'EBUSY' : transient-- > 0 ? 'EPERM' : null));
    const settings = store(format(renameTheme), { fs });
    await settings.load();
    expect(fs.copies).toBe(5);

    locked = false;
    await expect(settings.update({ defaultModel: 'opus' })).resolves.toMatchObject({
      version: 3,
      defaultModel: 'opus',
    });
    const backups = (await files()).filter((name) => name.includes('.v2-'));
    expect(backups).toHaveLength(1);
    expect(await readFile(join(dir, backups[0] ?? ''), 'utf8')).toBe(original);
    expect(await readJson(SETTINGS_FILE)).toMatchObject({ version: 3, defaultModel: 'opus' });
  });

  it('retries under a fresh name after a copy that left a partial file', async () => {
    const original = await readFile(FIXTURE_V2, 'utf8');
    await writeFile(path, original);
    let full = true;
    const fs: SettingsFs & { copies: string[] } = {
      copies: [],
      read: readBounded,
      rename,
      copyFileExclusive: async (from, to) => {
        fs.copies.push(to);
        if (full) {
          // A full disk: half the file lands, then the copy fails.
          await writeFile(to, original.slice(0, 10), { flag: 'wx' });
          throw errno('ENOSPC');
        }
        await copyFile(from, to, constants.COPYFILE_EXCL);
      },
      remove: (file) => rm(file, { force: true }),
    };
    const settings = store(format(renameTheme), { fs });
    await settings.load();
    expect(await files()).toEqual([SETTINGS_FILE]);

    full = false;
    await settings.update({ defaultModel: 'opus' });
    expect(new Set(fs.copies).size).toBe(fs.copies.length);
    const backups = (await files()).filter((name) => name.includes('.v2-'));
    expect(backups).toHaveLength(1);
    expect(await readFile(join(dir, backups[0] ?? ''), 'utf8')).toBe(original);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'v3'],
  ])('falls back instead of crashing when a step returns %s', async (_label, value) => {
    await writeFile(path, await readFile(FIXTURE_V2));
    const settings = store(format({ 2: () => value as never }));
    await settings.load();
    expect(settings.recovery()).toMatchObject({ reason: 'migration-failed' });
    expect(settings.recovery()?.message).toMatch(/did not return an object/);
  });

  it('falls back to the defaults when a step throws', async () => {
    await writeFile(path, await readFile(FIXTURE_V2));
    const settings = store(
      format({
        2: () => {
          throw new Error('boom');
        },
      }),
    );
    await settings.load();
    expect(settings.current()).toEqual(v3Defaults);
    expect(settings.recovery()).toMatchObject({ reason: 'migration-failed' });
    expect(settings.recovery()?.message).toMatch(/boom/);
  });

  it('falls back when no step exists for the file version', async () => {
    await writeFile(path, await readFile(FIXTURE_V2));
    const settings = store(format({}));
    await settings.load();
    expect(settings.recovery()).toMatchObject({ reason: 'migration-failed' });
  });
});
