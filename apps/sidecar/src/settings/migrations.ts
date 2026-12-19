/** A settings file as raw JSON, before the schema has seen it. */
export type RawSettings = Readonly<Record<string, unknown>>;

/**
 * Upgrades a file from one version to the next, keyed by the version it upgrades from: the step
 * at key `1` turns a version 1 file into a version 2 file and sets `version: 2`. Steps work on raw
 * JSON because the old shape no longer has a schema.
 */
export type SettingsMigrations = Readonly<Record<number, (raw: RawSettings) => RawSettings>>;

/**
 * The real migrations. A bump adds one step here, a fixture of the old file under
 * `src/fixtures/settings/`, and a test that loads it.
 *
 * Version 1 to 2 adds the onboarding state: a file that already has a projects folder came from
 * a person who set the app up, so it counts as onboarded.
 *
 * Version 2 to 3 adds what happens to an agent turn's change: it waits as a proposal, as every
 * earlier build did.
 */
export const SETTINGS_MIGRATIONS: SettingsMigrations = {
  1: (raw) => ({
    ...raw,
    version: 2,
    onboarded: typeof raw.projectsFolder === 'string',
    onboardingStep: 'check-mac',
  }),
  2: (raw) => ({ ...raw, version: 3, proposalMode: 'propose-first' }),
};

export type MigrationResult =
  | { readonly ok: true; readonly raw: RawSettings; readonly migratedFrom: number | null }
  | { readonly ok: false; readonly message: string };

/**
 * Run every step from the file's version up to `target`. A file already at `target` comes back
 * unchanged with `migratedFrom: null`. Never throws: a missing or failing step is an error result.
 */
export function migrateSettings(
  raw: RawSettings,
  version: number,
  target: number,
  migrations: SettingsMigrations,
): MigrationResult {
  let current = raw;
  for (let from = version; from < target; from += 1) {
    const step = migrations[from];
    if (step === undefined) {
      return { ok: false, message: `no migration from settings version ${String(from)}` };
    }
    // Steps are hand written against old JSON; a buggy one may return anything at runtime.
    let result: unknown;
    try {
      result = step(current);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return { ok: false, message: `migration from version ${String(from)} failed: ${reason}` };
    }
    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      return {
        ok: false,
        message: `migration from version ${String(from)} did not return an object`,
      };
    }
    current = result as RawSettings;
    if (current.version !== from + 1) {
      return {
        ok: false,
        message: `migration from version ${String(from)} did not set version ${String(from + 1)}`,
      };
    }
  }
  return { ok: true, raw: current, migratedFrom: version === target ? null : version };
}
