import { z } from 'zod';

import { ProviderErrorCodeSchema, ProviderIdSchema } from './provider.ts';

const turnBase = {
  sessionId: z.string().min(1),
  /** 1-based turn counter within the session. */
  turnId: z.number().int().min(1),
};

export const SessionStartedEventSchema = z.object({
  type: z.literal('started'),
  ...turnBase,
  providerId: ProviderIdSchema,
  model: z.string().optional(),
});

/** A chunk of assistant text. Concatenate the chunks of a turn to get the full reply. */
export const SessionTextEventSchema = z.object({
  type: z.literal('text'),
  ...turnBase,
  text: z.string(),
});

export const SessionToolUseEventSchema = z.object({
  type: z.literal('tool-use'),
  ...turnBase,
  toolUseId: z.string(),
  toolName: z.string(),
  input: z.unknown(),
});

export const SessionToolResultEventSchema = z.object({
  type: z.literal('tool-result'),
  ...turnBase,
  toolUseId: z.string(),
  isError: z.boolean(),
  content: z.string(),
});

export const FileEditOperationSchema = z.enum(['create', 'modify', 'delete', 'unknown']);
export type FileEditOperation = z.infer<typeof FileEditOperationSchema>;

export const SessionFileEditEventSchema = z.object({
  type: z.literal('file-edit'),
  ...turnBase,
  toolUseId: z.string(),
  path: z.string(),
  operation: FileEditOperationSchema,
});

export const SessionUsageEventSchema = z.object({
  type: z.literal('usage'),
  ...turnBase,
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0),
  cacheWriteTokens: z.number().int().min(0),
  costUsd: z.number().min(0).optional(),
});

/** The longest command or file text a permission preview carries; longer values are cut. */
export const PERMISSION_PREVIEW_MAX_CHARS = 4_000;
/** The longest path a file-write preview carries. */
export const PERMISSION_PREVIEW_MAX_PATH = 1_000;

/** The full command a shell tool would run, cut at {@link PERMISSION_PREVIEW_MAX_CHARS}. */
export const PermissionCommandPreviewSchema = z.object({
  kind: z.literal('command'),
  command: z.string().max(PERMISSION_PREVIEW_MAX_CHARS),
  /** True when the command was longer and was cut. */
  truncated: z.boolean(),
});

/**
 * The text a file tool would write. `before` is the text an edit replaces (absent when the
 * whole file is written); each text is cut at {@link PERMISSION_PREVIEW_MAX_CHARS}.
 */
export const PermissionFileWritePreviewSchema = z.object({
  kind: z.literal('file-write'),
  path: z.string().max(PERMISSION_PREVIEW_MAX_PATH),
  before: z.string().max(PERMISSION_PREVIEW_MAX_CHARS).optional(),
  after: z.string().max(PERMISSION_PREVIEW_MAX_CHARS),
  /** True when the path or either text was longer and was cut. */
  truncated: z.boolean(),
});

/** A structured, bounded preview of what a tool call would do, for the prompt to show. */
export const PermissionPreviewSchema = z.discriminatedUnion('kind', [
  PermissionCommandPreviewSchema,
  PermissionFileWritePreviewSchema,
]);
export type PermissionPreview = z.infer<typeof PermissionPreviewSchema>;

/**
 * The agent wants to use a tool that needs approval. The turn waits until the shell answers with
 * `session.permission-reply`; an unanswered request is denied after the session's timeout and the
 * turn ends with a `permission-timeout` error.
 *
 * Paths the call names in `file_path`, `path` or `notebook_path` (and the CLI's blocked path) that
 * lie outside the project, or start with `~`, are denied without asking and never appear here.
 * That check has limits: it is lexical, so a symlink inside the project that points outside it is
 * not detected; Glob patterns and MCP tool inputs are not checked; and Bash commands are never
 * path-checked, so `allow-session` on Bash grants an unrestricted shell for the rest of the
 * session.
 */
export const SessionPermissionRequestEventSchema = z.object({
  type: z.literal('permission-request'),
  ...turnBase,
  /** Unique within the session. The reply names it. */
  requestId: z.string().min(1),
  toolName: z.string(),
  /** A short rendering of the tool input for people to read, at most 500 characters. */
  inputSummary: z.string().max(500),
  /**
   * The project folder the session runs in. Approvals are scoped to it, within the limits above
   * (a Bash approval is not confined to it).
   */
  projectPath: z.string(),
  /** How long the request waits for an answer before it is denied, so the prompt can count down. */
  timeoutMs: z.number().int().min(1).optional(),
  /** What the call would do, for shell and file-writing tools; absent for other tools. */
  preview: PermissionPreviewSchema.optional(),
});

/**
 * How a permission request ended: answered (`allow-once`, `allow-session`, `deny`), unanswered
 * for the timeout (`timed-out`), or dropped because the turn ended or the session closed
 * (`cancelled`). Every request is followed by exactly one of these, before its turn's terminal
 * event, so a transcript records each decision.
 */
export const PermissionOutcomeSchema = z.enum([
  'allow-once',
  'allow-session',
  'deny',
  'timed-out',
  'cancelled',
]);
export type PermissionOutcome = z.infer<typeof PermissionOutcomeSchema>;

export const SessionPermissionResolvedEventSchema = z.object({
  type: z.literal('permission-resolved'),
  ...turnBase,
  requestId: z.string().min(1),
  outcome: PermissionOutcomeSchema,
});

export const TurnEndReasonSchema = z.enum(['completed', 'interrupted', 'max-turns']);
export type TurnEndReason = z.infer<typeof TurnEndReasonSchema>;

/** The turn ended without an error. Exactly one `done` or `error` closes every turn. */
export const SessionDoneEventSchema = z.object({
  type: z.literal('done'),
  ...turnBase,
  reason: TurnEndReasonSchema,
  result: z.string().optional(),
  durationMs: z.number().int().min(0),
});

export const SessionErrorEventSchema = z.object({
  type: z.literal('error'),
  ...turnBase,
  code: ProviderErrorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
});

export const SessionEventSchema = z.discriminatedUnion('type', [
  SessionStartedEventSchema,
  SessionTextEventSchema,
  SessionToolUseEventSchema,
  SessionToolResultEventSchema,
  SessionFileEditEventSchema,
  SessionUsageEventSchema,
  SessionPermissionRequestEventSchema,
  SessionPermissionResolvedEventSchema,
  SessionDoneEventSchema,
  SessionErrorEventSchema,
]);
export type SessionEvent = z.infer<typeof SessionEventSchema>;
export type SessionEventType = SessionEvent['type'];
export type SessionEventOf<T extends SessionEventType> = Extract<SessionEvent, { type: T }>;

export const TERMINAL_EVENT_TYPES = [
  'done',
  'error',
] as const satisfies readonly SessionEventType[];

export function isTerminalEvent(
  event: SessionEvent,
): event is SessionEventOf<'done'> | SessionEventOf<'error'> {
  return event.type === 'done' || event.type === 'error';
}
