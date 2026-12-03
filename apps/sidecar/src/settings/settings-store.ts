import { constants, copyFile, rename, rm } from 'node:fs/promises';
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
import { retryTransient, writeFileAtomic } from '../fs/atomic-write.ts';
import { type BoundedRead, readBounded } from '../fs/bounded-read.ts';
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

/** The largest settings file read; a real one is a few hundred bytes. */
export const SETTINGS_MAX_BYTES = 1024 * 1024;

/**
 * Refused update: the settings file on disk has no backup yet (an unusable file that could not be
 * moved aside, or an older version whose backup copy failed), so writing would destroy it. The
 * message goes to the UI over the wire, so it names no path; the log line has the details.
 */
export class SettingsFileBlockedError extends Error {
  readonly code = 'settings-file-blocked';

  constructor() {
    super(
      'the settings file could not be backed up, so it is left as it is and settings cannot be saved until it can be; close any program using it, or move it away, and try again',
    );
    this.name = 'SettingsFileBlockedError';
  }
}

/** The file operations the store uses, injectable so tests can make them fail. */
export interface SettingsFs {
  readonly read: (path: string, maxBytes: number) => Promise<BoundedRead>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly copyFileExclusive: (from: string, to: string) => Promise<void>;
  /** Removes a file; used only on a partial backup copy this store wrote itself. */
  readonly remove: (path: string) => Promise<void>;
}

const nodeFs: SettingsFs = {
  read: readBounded,
  rename,
  copyFileExclusive: (from, to) => copyFile(from, to, constants.COPYFILE_EXCL),
  remove: (path) => rm(path, { force: true }),
};

/** The backup still owed before the file on disk may be overwritten. */
type PendingBackup =
  | { readonly kind: 'move-aside'; readonly backupPath: string }
  /** The copy picks a fresh name on every attempt, so a partial file never blocks a retry. */
  | { readonly kind: 'copy-old-version'; readonly from: number };

const isMissing = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';

/** A partial update; `undefined` leaves a field as it is. */
export type PatchOf<S> = { readonly [K in Exclude<keyof S, 'version'>]?: S[K] | undefined };

export interface SettingsStoreOptions<S extends { readonly version: number }> {
  /** The settings file, normally `<app config dir>/settings.json`. */
  readonly path: string;
  readonly format: SettingsFormat<S>;
  readonly log: (message: string) => void;
  /** The clock for backup file names. */
  readonly now?: () => Date;
  readonly fs?: SettingsFs;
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
  private readonly fs: SettingsFs;
  private settings: S;
  /** Set while the file on disk still needs its backup; updates are refused until it is made. */
  private pending: PendingBackup | null = null;
  private recovered: SettingsRecovery | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private copyAttempts = 0;

  constructor(options: SettingsStoreOptions<S>) {
    this.path = options.path;
    this.format = options.format;
    this.log = options.log;
    this.now = options.now ?? now;
    this.fs = options.fs ?? nodeFs;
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
    await this.unblock();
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
      const read = await retryTransient(() => this.fs.read(this.path, SETTINGS_MAX_BYTES));
      if ('tooLarge' in read) {
        const limit = String(SETTINGS_MAX_BYTES);
        return { kind: 'broken', reason: 'unreadable', message: `larger than ${limit} bytes` };
      }
      text = read.text;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return { kind: 'fresh' };
      // Node's message names the absolute path; the recovery reaches the UI, so it carries the
      // errno only and the log keeps the full error.
      this.log(`settings: cannot read ${this.path}: ${String(error)}`);
      return {
        kind: 'broken',
        reason: 'unreadable',
        message: `the settings file cannot be read (${code ?? 'unknown error'})`,
      };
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

  /**
   * Move the unusable file aside and run on the defaults. When it cannot be moved, it stays in
   * place untouched and updates are refused until a later attempt moves it.
   */
  private async recover(reason: SettingsRecoveryReason, message: string): Promise<void> {
    const backupPath = `${this.path}.${reason}-${fileStamp(this.now())}.bak`;
    let kept: string | null = backupPath;
    try {
      await retryTransient(() => this.fs.rename(this.path, backupPath));
    } catch (error) {
      kept = null;
      this.pending = { kind: 'move-aside', backupPath };
      this.log(`settings: could not back up ${this.path}: ${String(error)}`);
    }
    this.log(`settings: ${message}; using the defaults${kept === null ? '' : `, kept ${kept}`}`);
    this.settings = this.format.defaults;
    this.recovered = { reason, message, backupPath: kept };
  }

  /**
   * Make the backup still owed, or refuse the write. A file that is gone (the person moved or
   * deleted it, as the error suggests) has nothing left to protect, so that unblocks too.
   */
  private async unblock(): Promise<void> {
    const pending = this.pending;
    if (pending === null) return;
    let kept: string;
    try {
      kept = await this.makeBackup(pending);
    } catch (error) {
      if (!isMissing(error)) {
        this.log(`settings: still cannot back up ${this.path}: ${String(error)}`);
        throw new SettingsFileBlockedError();
      }
      this.log(`settings: ${this.path} is gone, nothing to back up`);
      this.pending = null;
      return;
    }
    this.pending = null;
    if (pending.kind === 'move-aside' && this.recovered !== null) {
      this.recovered = { ...this.recovered, backupPath: kept };
    }
    this.log(`settings: kept ${kept}`);
  }

  /** Make the backup and return its path. */
  private async makeBackup(pending: PendingBackup): Promise<string> {
    if (pending.kind === 'copy-old-version') {
      return retryTransient(() => this.copyOldVersion(pending.from));
    }
    await retryTransient(() => this.fs.rename(this.path, pending.backupPath));
    return pending.backupPath;
  }

  /**
   * Copy the old version under a name no earlier attempt used. A copy that fails part way (a full
   * disk) may leave a partial file of its own, which is removed; `EEXIST` means the name belongs
   * to a file this attempt did not write, so that one is left alone.
   */
  private async copyOldVersion(from: number): Promise<string> {
    this.copyAttempts += 1;
    const suffix = this.copyAttempts === 1 ? '' : `-${String(this.copyAttempts)}`;
    const backupPath = `${this.path}.v${String(from)}-${fileStamp(this.now())}${suffix}.bak`;
    try {
      await this.fs.copyFileExclusive(this.path, backupPath);
      return backupPath;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'EEXIST') {
        await this.fs.remove(backupPath).catch(() => undefined);
      }
      throw error;
    }
  }

  /**
   * Keep the old file under a name no other migration uses, then write the migrated one. When the
   * copy fails nothing is written and updates are refused until a retried copy succeeds, so the
   * old version is never overwritten without a backup.
   */
  private async persistMigration(from: number): Promise<void> {
    const pending: PendingBackup = { kind: 'copy-old-version', from };
    try {
      await this.makeBackup(pending);
    } catch (error) {
      this.pending = pending;
      this.log(
        `settings: could not back up the version ${String(from)} file, not migrating it on disk yet: ${String(error)}`,
      );
      return;
    }
    try {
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
