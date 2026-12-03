import { z } from 'zod';

import { ProviderIdSchema } from './provider.ts';

/**
 * The `project.json` format this build reads and writes. Any shape change, including a new
 * field, bumps it. Mirrors `PROJECT_MANIFEST_VERSION` in `@frisket/core`; a sidecar test holds
 * the two together.
 */
export const PROJECT_MANIFEST_VERSION = 1;

/** The stages a project moves through, in order. Mirrors `PROJECT_STAGES` in `@frisket/core`. */
export const ProjectStageSchema = z.enum(['references', 'direction', 'blocks', 'design', 'export']);
export type ProjectStage = z.infer<typeof ProjectStageSchema>;

/** A project id: letters, digits, `-` and `_`, so it is safe in a file name and a URL. */
export const ProjectIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, 'must be 1 to 64 letters, digits, - or _');

/**
 * A provider session id. Transcript files are keyed by it, so it is limited to a safe charset
 * with a length cap and can never carry a path.
 */
export const SessionIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/, 'must be 1 to 128 letters, digits, - or _');

/** A template id: lowercase letters, digits, `-` and `_`, at most 64 characters. */
export const TemplateIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'must be 1 to 64 lowercase letters, digits, - or _');

/**
 * One viewport the proofs render at. Strict, like the manifest: an unknown key at a known
 * version is a hand edit or a bug, and rejecting it beats dropping it on the next write.
 */
export const ProofDeviceSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  label: z.string().min(1).max(40),
  width: z.number().int().min(1).max(10_000),
  height: z.number().int().min(1).max(10_000),
});
export type ProofDevice = z.infer<typeof ProofDeviceSchema>;

/**
 * `project.json` at the root of a project folder. Timestamps are ISO 8601 in UTC. Strict: every
 * shape change bumps the version, so an unknown key at this version is a hand edit or a bug and
 * is reported as `invalid-manifest` (naming the key) instead of being dropped on the next write.
 */
export const ProjectManifestSchema = z.strictObject({
  version: z.literal(PROJECT_MANIFEST_VERSION),
  id: ProjectIdSchema,
  name: z.string().min(1).max(120),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  stage: ProjectStageSchema,
  providerId: ProviderIdSchema,
  /** The provider session the next turn resumes, or null before the first turn. */
  sessionId: SessionIdSchema.nullable(),
  templateId: TemplateIdSchema,
  devices: z.array(ProofDeviceSchema).min(1),
});
export type ProjectManifest = z.infer<typeof ProjectManifestSchema>;

/**
 * Why a manifest could not be read. `newer-version` means a newer Frisket wrote it: the file is
 * fine and must not be overwritten.
 */
export const ManifestErrorCodeSchema = z.enum([
  'not-an-object',
  'missing-version',
  'invalid-version',
  'newer-version',
  'invalid-manifest',
]);
export type ManifestErrorCode = z.infer<typeof ManifestErrorCodeSchema>;

export const ManifestErrorSchema = z.object({
  code: ManifestErrorCodeSchema,
  message: z.string(),
  /** The version found in the file, when it had a numeric one. */
  foundVersion: z.number().optional(),
  /** The newest version this build reads. */
  supportedVersion: z.number(),
});
export type ManifestError = z.infer<typeof ManifestErrorSchema>;

export type ManifestParseResult =
  | { readonly ok: true; readonly manifest: ProjectManifest }
  | { readonly ok: false; readonly error: ManifestError };

const manifestError = (
  code: ManifestErrorCode,
  message: string,
  foundVersion?: number,
): ManifestParseResult => ({
  ok: false,
  error: {
    code,
    message,
    supportedVersion: PROJECT_MANIFEST_VERSION,
    ...(foundVersion === undefined ? {} : { foundVersion }),
  },
});

/**
 * Check a parsed `project.json`: the version first, so a file from a newer build is reported as
 * such rather than as a pile of shape errors, then the shape. Never throws.
 */
export function parseProjectManifest(raw: unknown): ManifestParseResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return manifestError('not-an-object', 'project.json is not a JSON object');
  }
  if (!Object.hasOwn(raw, 'version')) {
    return manifestError('missing-version', 'project.json has no version');
  }
  const { version } = raw as { version: unknown };
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return manifestError('invalid-version', 'project.json has a version that is not a number');
  }
  if (version > PROJECT_MANIFEST_VERSION) {
    return manifestError(
      'newer-version',
      `project.json is version ${String(version)}; this Frisket reads up to version ${String(PROJECT_MANIFEST_VERSION)}`,
      version,
    );
  }
  const parsed = ProjectManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    return manifestError('invalid-manifest', issues.join('; '), version);
  }
  return { ok: true, manifest: parsed.data };
}
