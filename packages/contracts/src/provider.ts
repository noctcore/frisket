import { z } from 'zod';

/** A provider id: lowercase, starts with a letter, such as `claude` or `codex`. */
export const ProviderIdSchema = z.string().regex(/^[a-z][a-z0-9-]*$/);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/** Whether the provider's CLI has a usable login. `unknown` when the CLI cannot say. */
export const AuthStateSchema = z.enum(['logged-in', 'logged-out', 'unknown']);
export type AuthState = z.infer<typeof AuthStateSchema>;

/**
 * Why an executable path override (from the settings, or a candidate being tested) was not used.
 * Detection then runs on the previous working path, so a bad override never breaks a working CLI.
 *
 * - `not-absolute`: a relative path, which would resolve against the sidecar's directory.
 * - `not-found`: nothing at that path (on Windows, also none of the PATHEXT extensions).
 * - `not-a-file`: a directory or another non-file, after following symlinks.
 * - `not-executable`: a file without execute permission (macOS and Linux), or on Windows a file
 *   Frisket will not run: no `.exe`, `.cmd`, `.bat` or `.com` extension, or a `%` in the path.
 * - `network-path`: a network location (a UNC or device path, or a mapped network drive), refused
 *   before use because reaching it makes Windows offer the person's credentials to that server.
 * - `env-override`: the provider's path environment variable is set and wins over the override.
 */
export const PathOverrideIssueSchema = z.enum([
  'not-absolute',
  'not-found',
  'not-a-file',
  'not-executable',
  'network-path',
  'env-override',
]);
export type PathOverrideIssue = z.infer<typeof PathOverrideIssueSchema>;

/** What `detect` found on this machine. Never contains credentials or account details. */
export const ProviderDetectionSchema = z.object({
  providerId: ProviderIdSchema,
  displayName: z.string(),
  installed: z.boolean(),
  executablePath: z.string().optional(),
  version: z.string().optional(),
  auth: AuthStateSchema,
  /** How the CLI is signed in, such as `claude.ai` or `api-key`. Never the account itself. */
  authMethod: z.string().optional(),
  /** Human-readable problems worth showing, such as a CLI below the supported version. */
  problems: z.array(z.string()),
  /** Set when a path override was asked for and not used; the rest describes the path in use. */
  pathOverrideIssue: PathOverrideIssueSchema.optional(),
});
export type ProviderDetection = z.infer<typeof ProviderDetectionSchema>;

/** What a provider can do. The UI degrades from these flags, never from the provider id. */
export const ProviderCapabilitiesSchema = z.object({
  streaming: z.boolean(),
  interrupt: z.boolean(),
  resume: z.boolean(),
  fileEdits: z.boolean(),
  costReporting: z.boolean(),
  images: z.boolean(),
  /** Asks the shell before tool use that needs approval (`permission-request` events). */
  permissions: z.boolean(),
  /** Changes the model of an open session; it applies from the next turn (`session.setModel`). */
  switchModel: z.boolean(),
});
export type ProviderCapabilities = z.infer<typeof ProviderCapabilitiesSchema>;

export const ModelDescriptorSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  description: z.string().optional(),
  isDefault: z.boolean(),
});
export type ModelDescriptor = z.infer<typeof ModelDescriptorSchema>;

export const ProviderSummarySchema = z.object({
  providerId: ProviderIdSchema,
  displayName: z.string(),
  capabilities: ProviderCapabilitiesSchema,
});
export type ProviderSummary = z.infer<typeof ProviderSummarySchema>;

/** The typed failure vocabulary every provider maps its own errors onto. */
export const ProviderErrorCodeSchema = z.enum([
  'unknown-provider',
  'not-installed',
  'not-authenticated',
  'unknown-session',
  'session-busy',
  'session-closed',
  'invalid-input',
  'unsupported',
  'timeout',
  'interrupt-timeout',
  'permission-timeout',
  'rate-limited',
  'provider-failure',
]);
export type ProviderErrorCode = z.infer<typeof ProviderErrorCodeSchema>;
