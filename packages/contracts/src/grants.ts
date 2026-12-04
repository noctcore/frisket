import { z } from 'zod';

import { AbsolutePathSchema } from './paths.ts';

/**
 * What a person picked in a native dialog the shell opened, and so what the grant may be used
 * for. A grant of one kind is never accepted for another.
 *
 * - `project-location`: a folder for one new project (`projects.create`, `picked`).
 * - `projects-folder`: the folder new projects go into (`settings.update`, `projectsFolder`).
 * - `claude-cli`: the Claude CLI executable (`settings.update` and `providers.detect`).
 */
export const GrantKindSchema = z.enum(['project-location', 'projects-folder', 'claude-cli']);
export type GrantKind = z.infer<typeof GrantKindSchema>;

/** The id of a grant the sidecar issued; unguessable, short lived, used once. */
export const GrantIdSchema = z.uuid();
export type GrantId = z.infer<typeof GrantIdSchema>;

/** A path the webview may only name through a grant: it never sends the path itself. */
export const GrantRefSchema = z.strictObject({ grantId: GrantIdSchema });
export type GrantRef = z.infer<typeof GrantRefSchema>;

/**
 * Shell only. The shell calls it after a native dialog returns a path, and hands the webview the
 * grant id. `sidecar_request` refuses it, so script in the webview can never mint a grant.
 */
export const GrantsIssueParamsSchema = z.strictObject({
  kind: GrantKindSchema,
  path: AbsolutePathSchema,
});
export const GrantsIssueResultSchema = z.object({
  grantId: GrantIdSchema,
  expiresAt: z.iso.datetime(),
});
