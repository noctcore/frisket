import { z } from 'zod';

import { ProjectIdSchema } from './project-manifest.ts';

/**
 * A proposal is one agent turn's change to the project folder, captured against the tree as it
 * was before the turn started. It waits under `.frisket/proposals/<id>/` until the person applies
 * it (one git commit) or discards it (the pre-turn tree comes back byte for byte).
 */
export const ProposalIdSchema = z.string().regex(/^[a-z0-9-]{8,64}$/);

/** How one file changed in a proposal. */
export const ProposalFileChangeSchema = z.enum(['added', 'modified', 'deleted']);
export type ProposalFileChange = z.infer<typeof ProposalFileChangeSchema>;

export const ProposalFileSchema = z.strictObject({
  /** Relative to the project folder, with forward slashes on every OS. */
  path: z.string().min(1),
  change: ProposalFileChangeSchema,
});
export type ProposalFile = z.infer<typeof ProposalFileSchema>;

/**
 * Which state the working tree shows while the proposal waits: the proposed change, or the tree
 * from before the turn (Compare).
 */
export const ProposalViewSchema = z.enum(['proposed', 'pre-turn']);
export type ProposalView = z.infer<typeof ProposalViewSchema>;

/** What the working tree shows now: `switching` while a Compare or Discard was cut short. */
export const ProposalShownSchema = z.enum(['proposed', 'pre-turn', 'switching']);
export type ProposalShown = z.infer<typeof ProposalShownSchema>;

/**
 * `pending` waits for Apply, Compare or Discard. `failed` is a turn whose change could not be
 * captured (files and patch are empty); it can only be discarded, back to the pre-turn tree.
 */
export const ProposalStatusSchema = z.enum(['pending', 'failed']);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const ProposalSchema = z.strictObject({
  id: ProposalIdSchema,
  projectId: ProjectIdSchema,
  status: ProposalStatusSchema,
  /** The prompt of the turn that made the change. */
  prompt: z.string(),
  createdAt: z.iso.datetime(),
  view: ProposalShownSchema,
  files: z.array(ProposalFileSchema),
  /** The unified diff (git's binary format for binary files), pre-turn to proposed. */
  patch: z.string(),
  /** True when the diff was longer than the wire carries; the files list is still complete. */
  patchTruncated: z.boolean(),
  /** The turn changed a `.gitignore` or the local exclude file; worth a look before Apply. */
  changesIgnoreRules: z.boolean(),
  /**
   * Recovered after Frisket stopped during the turn or its capture: the files were captured on
   * the next open, so edits made between the stop and that open may be part of it. Discard then
   * refuses (`proposal-conflict`) for files modified after the agent's last activity, unless
   * `overwrite` is set.
   */
  recovered: z.boolean(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

/** The longest diff a proposal carries on the wire, in UTF-16 code units. */
export const PROPOSAL_PATCH_MAX_LENGTH = 512 * 1024;

export const ProposalsListParamsSchema = z.strictObject({ projectId: ProjectIdSchema });
/** At most one proposal waits per project; the list is empty or holds it. */
export const ProposalsListResultSchema = z.object({ proposals: z.array(ProposalSchema) });

export const ProposalRefParamsSchema = z.strictObject({
  projectId: ProjectIdSchema,
  proposalId: ProposalIdSchema,
});

/**
 * Apply makes one commit in the project's git history with the changed files as they were on
 * disk after the turn (any uncommitted edits the person had in those files before the turn are
 * part of it).
 */
export const ProposalsApplyResultSchema = z.object({
  commit: z.string().regex(/^[0-9a-f]{40,64}$/),
});
/**
 * Put the pre-turn tree back. Without `overwrite` it is refused (`proposal-conflict`, naming the
 * files) when a changed file was edited after the turn: for a pending proposal its bytes differ
 * from the side shown, for a failed one it was modified after the turn ended. With
 * `overwrite: true` the check is skipped and the pre-turn side is written over those edits; this
 * is the only way Frisket overwrites edits made after a turn.
 */
export const ProposalsDiscardParamsSchema = ProposalRefParamsSchema.extend({
  overwrite: z.boolean().optional(),
});
export const ProposalsDiscardResultSchema = z.object({});

/** Show the proposed or the pre-turn state in the working tree. Safe to repeat. */
export const ProposalsCompareParamsSchema = ProposalRefParamsSchema.extend({
  show: ProposalViewSchema,
});
export const ProposalsCompareResultSchema = z.object({ proposal: ProposalSchema });

/**
 * Pushed when a turn's change was captured (or found empty), so the UI lists again. With the
 * `apply-directly` setting the sidecar applies the captured change itself and says how that went
 * here. A turn recovered on open pushes nothing; the UI finds it on its next list.
 */
export const ProposalsChangedEventSchema = z.object({
  type: z.literal('proposals.changed'),
  projectId: ProjectIdSchema,
  /** The prompt of the turn that just ended, so the UI can place a note after that turn. */
  prompt: z.string(),
  /** Apply directly committed the turn's change as this commit; nothing waits any more. */
  appliedCommit: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .optional(),
  /** Apply directly failed, so the proposal waits for review; the reason, for the person. */
  applyError: z.string().optional(),
});
export type ProposalsChangedEvent = z.infer<typeof ProposalsChangedEventSchema>;
