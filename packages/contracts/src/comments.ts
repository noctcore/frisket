import { z } from 'zod';

import { ProjectIdSchema } from './project-manifest.ts';
import {
  PROOF_MESSAGE_MAX_INDEX,
  PROOF_MESSAGE_MAX_STAMP,
  PROOF_MESSAGE_MAX_TEXT,
} from './proof-messages.ts';
import { HIDDEN_CHARACTER_SOURCE } from './session-events.ts';

/**
 * Comments pinned to elements of the proofs. They live in the project, in
 * `.frisket/comments.json`, so they survive a reload, a restart and a hot reload, and stay until
 * the person resolves or removes them. A resolved comment stays in the file with its time.
 *
 * The comment's text is the person's own words. Everything else about the element (its stamp,
 * tag, component and text) came from the page when the person clicked it, so it is a claim: the
 * sidecar checks the stamp with the shared stamp parser on every write and every read.
 */

/** The version of `.frisket/comments.json`; a file with another version is not read. */
export const COMMENTS_FILE_VERSION = 1;
/** The most comments a project keeps, open and resolved together. */
export const COMMENTS_MAX = 200;
/** The longest comment, in UTF-16 code units. */
export const COMMENT_TEXT_MAX = 2_000;
/** The largest comments file the sidecar reads, in bytes. */
export const COMMENTS_FILE_MAX_BYTES = 2 * 1024 * 1024;
/** The most comments one Send to agent carries. */
export const COMMENTS_PER_TURN_MAX = 10;

export const CommentIdSchema = z.string().regex(/^[a-z0-9-]{8,64}$/);

/** No control characters but line breaks and tabs: a comment may have several lines. */
const HIDDEN = new RegExp(HIDDEN_CHARACTER_SOURCE, 'u');

/** Said when a comment holds characters that do not show as themselves. */
export const COMMENT_HIDDEN_CHARACTERS_MESSAGE =
  'This comment has hidden characters (for example joined emoji). Remove them to save.';

/** True when the text holds a control or hidden character (tab, line feed and CRLF are fine). */
export function commentHasHiddenCharacters(text: string): boolean {
  return HIDDEN.test(text.replaceAll('\r\n', '\n'));
}

/** What a person wrote on an element: not blank, at most {@link COMMENT_TEXT_MAX} code units. */
export const CommentTextSchema = z
  .string()
  .max(COMMENT_TEXT_MAX)
  .refine((value) => value.trim().length > 0, 'must not be blank')
  .refine(
    (value) => !commentHasHiddenCharacters(value),
    'must not hold control or hidden characters',
  );

/** The element a comment is pinned to, as the proof reported it when the person clicked it. */
export const CommentElementSchema = z.strictObject({
  /** The element's source stamp, `<file in the app folder>:<line>:<column>`. */
  stamp: z
    .string()
    .min(1)
    .max(PROOF_MESSAGE_MAX_STAMP)
    .regex(/^[^\p{Cc}]*$/u),
  /** Which of the elements with the stamp. */
  index: z.number().int().min(0).max(PROOF_MESSAGE_MAX_INDEX),
  /** The proof the comment was made in. */
  device: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  tag: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  component: z
    .string()
    .regex(/^[A-Z][A-Za-z0-9]{0,79}$/)
    .nullable(),
  /** The element's text when the comment was made. */
  text: z.string().max(PROOF_MESSAGE_MAX_TEXT),
});
export type CommentElement = z.infer<typeof CommentElementSchema>;

export const ElementCommentSchema = z.strictObject({
  id: CommentIdSchema,
  element: CommentElementSchema,
  text: CommentTextSchema,
  createdAt: z.iso.datetime(),
  /** When the comment last went to the agent, or null. Sent comments stay open. */
  sentAt: z.iso.datetime().nullable(),
  /** When the comment was resolved, or null while it is open. */
  resolvedAt: z.iso.datetime().nullable(),
});
export type ElementComment = z.infer<typeof ElementCommentSchema>;

/** What `.frisket/comments.json` holds. */
export const CommentsFileSchema = z.strictObject({
  version: z.literal(COMMENTS_FILE_VERSION),
  comments: z.array(ElementCommentSchema).max(COMMENTS_MAX),
});
export type CommentsFile = z.infer<typeof CommentsFileSchema>;

export const CommentsListParamsSchema = z.strictObject({ projectId: ProjectIdSchema });
export const CommentsListResultSchema = z.object({
  comments: z.array(ElementCommentSchema).max(COMMENTS_MAX),
});

export const CommentsAddParamsSchema = z.strictObject({
  projectId: ProjectIdSchema,
  element: CommentElementSchema,
  text: CommentTextSchema,
});
export const CommentResultSchema = z.object({ comment: ElementCommentSchema });

/** Resolves an open comment, or opens a resolved one again with `resolved: false`. */
export const CommentsResolveParamsSchema = z.strictObject({
  projectId: ProjectIdSchema,
  commentId: CommentIdSchema,
  resolved: z.boolean(),
});

export const CommentsRemoveParamsSchema = z.strictObject({
  projectId: ProjectIdSchema,
  commentId: CommentIdSchema,
});
export const CommentsRemoveResultSchema = z.object({});

/** Records that these comments went to the agent; they stay open. */
export const CommentsMarkSentParamsSchema = z.strictObject({
  projectId: ProjectIdSchema,
  commentIds: z.array(CommentIdSchema).min(1).max(COMMENTS_PER_TURN_MAX),
});
export const CommentsMarkSentResultSchema = z.object({
  comments: z.array(ElementCommentSchema).max(COMMENTS_PER_TURN_MAX),
});
