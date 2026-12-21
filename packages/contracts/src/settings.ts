import { z } from 'zod';

import { GrantRefSchema } from './grants.ts';
import { AbsolutePathSchema } from './paths.ts';
import { ProviderIdSchema } from './provider.ts';

/**
 * The settings file format this build reads and writes. A change that an older file cannot be
 * read into (a renamed or removed field, a new value with no default) bumps it and adds a
 * migration from the previous version in the sidecar.
 */
export const SETTINGS_VERSION = 3;

/** The app theme. `system` follows the OS; the others pin `[data-theme]` on the root. */
export const ThemeSchema = z.enum(['system', 'light', 'dark']);
export type Theme = z.infer<typeof ThemeSchema>;

/**
 * Which agent tool uses wait for the person's answer. Reading files inside the project never
 * asks. Settings holds the mode new chats start in; the composer changes it for one chat
 * (`session.setPermissionMode`), and a change applies from the chat's next tool call.
 *
 * - `always-ask`: every tool that writes a file or runs a command asks first, and no answer
 *   covers more than the call it answers (the strict mode).
 * - `ask-before-shell`: file edits inside the project run (they become proposals); shell
 *   commands such as installs, builds and git ask first. The default.
 * - `trust-project`: tools acting inside the project folder run without asking, including shell
 *   commands that plainly stay inside it; anything that may reach outside asks.
 * - `dont-ask`: every tool runs without asking, inside or outside the project folder. Only a file
 *   tool writing the project's `.git` or `.frisket` folder still asks.
 *
 * In every mode but `dont-ask` a file tool naming a path outside the project folder is refused
 * without asking.
 */
export const PermissionModeSchema = z.enum([
  'always-ask',
  'ask-before-shell',
  'trust-project',
  'dont-ask',
]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

/**
 * What happens to an agent turn's change in a project.
 *
 * - `propose-first`: the change waits as a proposal with a diff until the person applies,
 *   compares or discards it. The default.
 * - `apply-directly`: the change is applied (one commit) as soon as the turn ends. It is still
 *   captured as a proposal first, so a failed Apply leaves it waiting for review instead.
 */
export const ProposalModeSchema = z.enum(['propose-first', 'apply-directly']);
export type ProposalMode = z.infer<typeof ProposalModeSchema>;

/**
 * The steps of onboarding, in order. The first two are built; the other three arrive with the
 * skills library and the standards engine and can be skipped until then.
 */
export const ONBOARDING_STEPS = [
  'check-mac',
  'projects-folder',
  'default-skills',
  'standards-bar',
  'figma',
] as const;
export const OnboardingStepSchema = z.enum(ONBOARDING_STEPS);
export type OnboardingStep = z.infer<typeof OnboardingStepSchema>;

/**
 * Durable app settings, stored by the sidecar as `settings.json` in the app config dir. Strict,
 * like the project manifest: an unknown key at a known version is a hand edit or a bug, and the
 * store moves such a file aside to a backup instead of dropping the key on the next write.
 */
export const SettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  /** Where new projects are created. Null until onboarding picks one. */
  projectsFolder: AbsolutePathSchema.nullable(),
  defaultProviderId: ProviderIdSchema,
  /** The model new sessions use, or null for the provider's default. */
  defaultModel: z.string().min(1).nullable(),
  permissionMode: PermissionModeSchema,
  proposalMode: ProposalModeSchema,
  /**
   * Forward `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` to the agent CLI. Off by default, so a
   * key in the environment never overrides the subscription login and bills an API account.
   * The `FRISKET_ALLOW_API_KEY` environment variable wins over this when it is set.
   */
  allowApiKey: z.boolean(),
  theme: ThemeSchema,
  /** The `claude` executable to use instead of the one found on PATH, or null to search. */
  claudePath: AbsolutePathSchema.nullable(),
  /** Whether onboarding has been finished. Settings can start it again by clearing this. */
  onboarded: z.boolean(),
  /** The onboarding step the person is on, so a relaunch resumes there. */
  onboardingStep: OnboardingStepSchema,
});
export type Settings = z.infer<typeof SettingsSchema>;

/** What a fresh install starts with, and what an unreadable settings file falls back to. */
export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  projectsFolder: null,
  defaultProviderId: 'claude',
  defaultModel: null,
  permissionMode: 'ask-before-shell',
  proposalMode: 'propose-first',
  allowApiKey: false,
  theme: 'system',
  claudePath: null,
  onboarded: false,
  onboardingStep: 'check-mac',
};

/**
 * A partial update of the stored values: what the sidecar's store applies once grants are
 * resolved to paths. Never on the wire.
 */
export const SettingsValuesPatchSchema = SettingsSchema.omit({ version: true }).partial().strict();
export type SettingsValuesPatch = z.infer<typeof SettingsValuesPatchSchema>;

/**
 * A partial update: only the fields present change, and `null` clears a nullable field. Unknown
 * fields are refused, so a typo fails loudly instead of being dropped. The version is the
 * sidecar's to set. `projectsFolder` and `claudePath` are set only through a grant from the
 * shell's native dialog (`projects-folder` and `claude-cli`), never as a path the webview names.
 */
export const SettingsPatchSchema = SettingsSchema.omit({
  version: true,
  projectsFolder: true,
  claudePath: true,
})
  .extend({ projectsFolder: GrantRefSchema.nullable(), claudePath: GrantRefSchema.nullable() })
  .partial()
  .strict();
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/** Why a settings method failed, carried as `settingsCode` on a `settings-error` wire error. */
export const SettingsErrorCodeSchema = z.enum([
  /** The file on disk has no backup yet, so it is not overwritten; saving is refused. */
  'settings-file-blocked',
]);
export type SettingsErrorCode = z.infer<typeof SettingsErrorCodeSchema>;

/** Why the settings file could not be used. */
export const SettingsRecoveryReasonSchema = z.enum([
  'unreadable',
  'not-json',
  'invalid',
  'newer-version',
  'migration-failed',
]);
export type SettingsRecoveryReason = z.infer<typeof SettingsRecoveryReasonSchema>;

/**
 * Set when the settings file could not be used at startup: the sidecar moved it aside to
 * `backupPath` (null when even that failed) and runs on the defaults, so the UI can say so.
 */
export const SettingsRecoverySchema = z.object({
  reason: SettingsRecoveryReasonSchema,
  message: z.string(),
  backupPath: z.string().nullable(),
});
export type SettingsRecovery = z.infer<typeof SettingsRecoverySchema>;

export const SettingsGetParamsSchema = z.object({});
export const SettingsGetResultSchema = z.object({
  settings: SettingsSchema,
  recovery: SettingsRecoverySchema.nullable(),
});

export const SettingsUpdateParamsSchema = SettingsPatchSchema;
export const SettingsUpdateResultSchema = z.object({ settings: SettingsSchema });
