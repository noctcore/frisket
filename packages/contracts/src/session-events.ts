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
