import { z } from 'zod';

import { ProjectIdSchema } from './project-manifest.ts';
import { CommentRequestsSchema, SelectionContextSchema } from './selection-request.ts';
import { SessionEventSchema } from './session-events.ts';

/**
 * One line of a project's transcript, `.frisket/transcripts/<session>.ndjson`. Every line is a
 * JSON object on its own line. `event` is a session event as the sidecar emitted it; `prompt` is
 * what the person sent (events carry only the agent's side), with the selection it was about; `notice` is a line Frisket itself
 * wrote into the conversation, such as "the earlier session could not be resumed".
 */
export const TranscriptLineSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('event'), at: z.iso.datetime(), event: SessionEventSchema }),
  z.object({
    kind: z.literal('prompt'),
    at: z.iso.datetime(),
    sessionId: z.string().min(1),
    turnId: z.number().int().min(1),
    text: z.string(),
    /** The element a command from the inspector was about; its crop keeps only the thumbnail. */
    selection: SelectionContextSchema.optional(),
    /** The comments a Send to agent carried, each with its element. */
    comments: CommentRequestsSchema.optional(),
  }),
  z.object({
    kind: z.literal('notice'),
    at: z.iso.datetime(),
    sessionId: z.string().min(1),
    text: z.string(),
  }),
]);
export type TranscriptLine = z.infer<typeof TranscriptLineSchema>;

export const TranscriptsReadParamsSchema = z.object({ projectId: ProjectIdSchema });

/**
 * The stored conversation of a project, oldest line first, from every transcript file of the
 * project that is still kept. `skippedLines` counts lines that were damaged and left out.
 */
export const TranscriptsReadResultSchema = z.object({
  lines: z.array(TranscriptLineSchema),
  skippedLines: z.number().int().min(0),
});
