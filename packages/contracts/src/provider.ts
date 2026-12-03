import { z } from 'zod';

/** A provider id: lowercase, starts with a letter, such as `claude` or `codex`. */
export const ProviderIdSchema = z.string().regex(/^[a-z][a-z0-9-]*$/);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

/** Whether the provider's CLI has a usable login. `unknown` when the CLI cannot say. */
export const AuthStateSchema = z.enum(['logged-in', 'logged-out', 'unknown']);
export type AuthState = z.infer<typeof AuthStateSchema>;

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
  'rate-limited',
  'provider-failure',
]);
export type ProviderErrorCode = z.infer<typeof ProviderErrorCodeSchema>;
