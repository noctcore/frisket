import { z } from 'zod';

import { DevServerLogEventSchema, DevServerStatusEventSchema } from './devserver.ts';
import { MethodNameSchema } from './methods.ts';
import { ProjectErrorCodeSchema } from './projects.ts';
import { ProposalsChangedEventSchema } from './proposals.ts';
import { ProviderErrorCodeSchema } from './provider.ts';
import { SessionEventSchema } from './session-events.ts';
import { SettingsErrorCodeSchema } from './settings.ts';

/**
 * The wire protocol between the desktop shell and the sidecar: newline-delimited JSON on stdio.
 * stdin carries requests, stdout carries responses, errors and events, stderr carries logs only.
 * Bump the version on any breaking change; the shell refuses a sidecar that reports another one.
 */
export const PROTOCOL_VERSION = 1;

const v = z.literal(PROTOCOL_VERSION);

export const RequestEnvelopeSchema = z.object({
  v,
  kind: z.literal('request'),
  id: z.string().min(1),
  method: MethodNameSchema,
  params: z.unknown(),
});
export type RequestEnvelope = z.infer<typeof RequestEnvelopeSchema>;

export const ResponseEnvelopeSchema = z.object({
  v,
  kind: z.literal('response'),
  id: z.string().min(1),
  result: z.unknown(),
});
export type ResponseEnvelope = z.infer<typeof ResponseEnvelopeSchema>;

export const WireErrorCodeSchema = z.enum([
  'parse-error',
  'invalid-request',
  'unknown-method',
  'invalid-params',
  'provider-error',
  'settings-error',
  'project-error',
  /** A grant id that is unknown, expired, already used, or of another kind: pick again. */
  'grant-invalid',
  /** A shell-only method sent through the webview relay; never reaches the sidecar. */
  'shell-only',
  'internal-error',
]);
export type WireErrorCode = z.infer<typeof WireErrorCodeSchema>;

export const WireErrorSchema = z.object({
  code: WireErrorCodeSchema,
  message: z.string(),
  /** Set when `code` is `provider-error`: the provider's typed failure. */
  providerCode: ProviderErrorCodeSchema.optional(),
  /** Set when `code` is `settings-error`: why the settings method failed. */
  settingsCode: SettingsErrorCodeSchema.optional(),
  /** Set when `code` is `project-error`: why the project method failed. */
  projectCode: ProjectErrorCodeSchema.optional(),
});
export type WireError = z.infer<typeof WireErrorSchema>;

export const ErrorEnvelopeSchema = z.object({
  v,
  kind: z.literal('error'),
  /** The failed request's id, or null when the line could not be read as a request at all. */
  id: z.string().nullable(),
  error: WireErrorSchema,
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

export const SidecarReadyEventSchema = z.object({
  type: z.literal('sidecar.ready'),
  protocolVersion: z.number().int().min(1),
  sidecarVersion: z.string(),
});

export const SessionEventEnvelopeSchema = z.object({
  type: z.literal('session.event'),
  event: SessionEventSchema,
});

export const SidecarEventSchema = z.discriminatedUnion('type', [
  SidecarReadyEventSchema,
  SessionEventEnvelopeSchema,
  DevServerLogEventSchema,
  DevServerStatusEventSchema,
  ProposalsChangedEventSchema,
]);
export type SidecarEvent = z.infer<typeof SidecarEventSchema>;

export const EventEnvelopeSchema = z.object({
  v,
  kind: z.literal('event'),
  event: SidecarEventSchema,
});
export type EventEnvelope = z.infer<typeof EventEnvelopeSchema>;

/** Everything the sidecar writes to stdout. */
export const SidecarOutboundSchema = z.discriminatedUnion('kind', [
  ResponseEnvelopeSchema,
  ErrorEnvelopeSchema,
  EventEnvelopeSchema,
]);
export type SidecarOutbound = z.infer<typeof SidecarOutboundSchema>;

/** Encode one message as exactly one NDJSON line. */
export function encodeLine(message: RequestEnvelope | SidecarOutbound): string {
  return `${JSON.stringify(message)}\n`;
}
