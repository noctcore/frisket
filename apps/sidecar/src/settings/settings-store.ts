import { copyFile, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

import {
  DEFAULT_SETTINGS,
  type Settings,
  SETTINGS_VERSION,
  type SettingsRecovery,
  type SettingsRecoveryReason,
  SettingsSchema,
} from '@frisket/contracts';
import type { z } from 'zod';

import { now } from '../clock.ts';
import { writeFileAtomic } from './atomic-write.ts';
import {
  migrateSettings,
  type RawSettings,
  SETTINGS_MIGRATIONS,
  type SettingsMigrations,
} from './migrations.ts';

/** The settings file name inside the app config dir. */
export const SETTINGS_FILE = 'settings.json';

/** A settings format: its version, schema, defaults and the steps up from older versions. */
export interface SettingsFormat<S extends { readonly version: number }> {
  readonly version: number;
  readonly schema: z.ZodType<S>;
  readonly defaults: S;
  readonly migrations: SettingsMigrations;
}

/** The format this build ships. Tests pass their own to exercise a version bump. */
export const SETTINGS_FORMAT: SettingsFormat<Settings> = {
  version: SETTINGS_VERSION,
  schema: SettingsSchema,
  defaults: DEFAULT_SETTINGS,
  migrations: SETTINGS_MIGRATIONS,
};

/** A partial update; `undefined` leaves a field as it is. */
export type PatchOf<S> = { readonly [K in Exclude<keyof S, 'version'>]?: S[K] | undefined };

export interface SettingsStoreOptions<S extends { readonly version: number }> {
  /** The settings file, normally `<app config dir>/settings.json`. */
  readonly path: string;
  readonly format: SettingsFormat<S>;
  readonly log: (message: string) => void;
  /** The clock for backup file names. */
  readonly now?: () => Date;
}

type LoadOutcome<S> =
  | { readonly kind: 'fresh' }
  | { readonly kind: 'loaded'; readonly settings: S; readonly migratedFrom: number | null }
  | { readonly kind: 'broken'; readonly reason: SettingsRecoveryReason; readonly message: string };

const isRecord = (value: unknown): value is RawSettings =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A timestamp that is safe in a file name on every OS (no colons). */
const fileStamp = (date: Date): string => date.toISOString().replace(/[:.]/g, '-');

/**
 * The settings file, owned by the sidecar. `load` reads it once at startup: a missing file means
 * defaults; an older version is migrated, the old file kept as `settings.json.v<n>.bak` and the
 * new one written; a file that cannot be used (not JSON, wrong shape, from a newer build, a
 * failed migration) is moved aside to a backup and the defaults are used, so a bad file never
 * stops the app. `update` applies a partial patch and writes the file atomically; updates run one
 * at a time in the order they arrive.
 */
export class SettingsStore<S extends { readonly version: number } = Settings> {
  private readonly path: string;
  private readonly format: SettingsFormat<S>;
  private readonly log: (message: string) => void;
  private readonly now: () => Date;
  private settings: S;
  private recovered: SettingsRecovery | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: SettingsStoreOptions<S>) {
    this.path = options.path;
    this.format = options.format;
    this.log = options.log;
    this.now = options.now ?? now;
    this.settings = options.format.defaults;
  }

  /** The settings in effect. The defaults until `load` has run. */
  current(): S {
    return this.settings;
  }

  /** What happened to an unusable settings file at startup, or null. */
  recovery(): SettingsRecovery | null {
    return this.recovered;
  }

  /** Read the file. Never throws: every failure ends on the defaults. */
  async load(): Promise<void> {
    const outcome = await this.read();
    if (outcome.kind === 'fresh') return;
    if (outcome.kind === 'broken') {
      await this.recover(outcome.reason, outcome.message);
      return;
    }
    this.settings = outcome.settings;
    if (outcome.migratedFrom !== null) await this.persistMigration(outcome.migratedFrom);
  }

  /** Apply `patch`, write the file, and return the new settings. Throws if the write fails. */
  update(patch: PatchOf<S>): Promise<S> {
    const next = this.queue.then(() => this.apply(patch));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async apply(patch: PatchOf<S>): Promise<S> {
    const merged: Record<string, unknown> = { ...this.settings };
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) merged[key] = value;
    }
    merged.version = this.format.version;
    const settings = this.format.schema.parse(merged);
    await writeFileAtomic(this.path, `${JSON.stringify(settings, null, 2)}\n`);
    this.settings = settings;
    return settings;
  }

  private async read(): Promise<LoadOutcome<S>> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return { kind: 'fresh' };
      const message = error instanceof Error ? error.message : String(error);
      return { kind: 'broken', reason: 'unreadable', message };
    }
    // Windows PowerShell 5 writes UTF-8 with a byte order mark, which JSON.parse refuses.
    if (text.startsWith('\uFEFF')) text = text.slice(1);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { kind: 'broken', reason: 'not-json', message: 'the settings file is not JSON' };
    }
    if (!isRecord(raw)) {
      return { kind: 'broken', reason: 'invalid', message: 'the settings file is not an object' };
    }
    const { version } = raw;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      return { kind: 'broken', reason: 'invalid', message: 'the settings file has no version' };
    }
    if (version > this.format.version) {
      return {
        kind: 'broken',
        reason: 'newer-version',
        message: `the settings file is version ${String(version)}; this build reads up to ${String(this.format.version)}`,
      };
    }
    const migrated = migrateSettings(raw, version, this.format.version, this.format.migrations);
    if (!migrated.ok)
      return { kind: 'broken', reason: 'migration-failed', message: migrated.message };
    const parsed = this.format.schema.safeParse(migrated.raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
      );
      return { kind: 'broken', reason: 'invalid', message: issues.join('; ') };
    }
    return { kind: 'loaded', settings: parsed.data, migratedFrom: migrated.migratedFrom };
  }

  /** Move the unusable file aside and run on the defaults. */
  private async recover(reason: SettingsRecoveryReason, message: string): Promise<void> {
    const backupPath = `${this.path}.${reason}-${fileStamp(this.now())}.bak`;
    let kept: string | null = backupPath;
    try {
      await rename(this.path, backupPath);
    } catch (error) {
      kept = null;
      this.log(`settings: could not back up ${this.path}: ${String(error)}`);
    }
    this.log(`settings: ${message}; using the defaults${kept === null ? '' : `, kept ${kept}`}`);
    this.settings = this.format.defaults;
    this.recovered = { reason, message, backupPath: kept };
  }

  /** Keep the old file, then write the migrated one. A failed write keeps the old file in use. */
  private async persistMigration(from: number): Promise<void> {
    try {
      await copyFile(this.path, `${this.path}.v${String(from)}.bak`);
      await writeFileAtomic(this.path, `${JSON.stringify(this.settings, null, 2)}\n`);
      this.log(`settings: migrated from version ${String(from)} to ${String(this.format.version)}`);
    } catch (error) {
      this.log(`settings: could not write the migrated file: ${String(error)}`);
    }
  }
}

/** The settings store for this process, at `<configDir>/settings.json`. */
export function createSettingsStore(
  configDir: string,
  log: (message: string) => void,
): SettingsStore {
  return new SettingsStore({ path: join(configDir, SETTINGS_FILE), format: SETTINGS_FORMAT, log });
}
