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

export const ProposalSchema = z.strictObject({
  id: ProposalIdSchema,
  projectId: ProjectIdSchema,
  /** The prompt of the turn that made the change. */
  prompt: z.string(),
  createdAt: z.iso.datetime(),
  view: ProposalViewSchema,
  files: z.array(ProposalFileSchema),
  /** The unified diff (git's binary format for binary files), pre-turn to proposed. */
  patch: z.string(),
  /** True when the diff was longer than the wire carries; the files list is still complete. */
  patchTruncated: z.boolean(),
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

/** Apply makes one commit in the project's git history. */
export const ProposalsApplyResultSchema = z.object({
  commit: z.string().regex(/^[0-9a-f]{40,64}$/),
});
export const ProposalsDiscardResultSchema = z.object({});

/** Show the proposed or the pre-turn state in the working tree. Safe to repeat. */
export const ProposalsCompareParamsSchema = ProposalRefParamsSchema.extend({
  show: ProposalViewSchema,
});
export const ProposalsCompareResultSchema = z.object({ proposal: ProposalSchema });
