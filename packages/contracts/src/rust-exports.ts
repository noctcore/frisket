import type { z } from 'zod';

import {
  DevServerFailureCodeSchema,
  DevServerFailureSchema,
  DevServerRefParamsSchema,
  DevServerStateSchema,
  DevServerStatusSchema,
  PackageManagerRunnerSchema,
} from './devserver.ts';
import { GrantKindSchema, GrantsIssueParamsSchema, GrantsIssueResultSchema } from './grants.ts';
import {
  MethodNameSchema,
  PermissionDecisionSchema,
  ProvidersDetectParamsSchema,
  ProvidersDetectResultSchema,
  ProvidersListResultSchema,
  ProvidersModelsParamsSchema,
  ProvidersModelsResultSchema,
  SessionPermissionReplyParamsSchema,
  SessionRefParamsSchema,
  SessionSetModelParamsSchema,
  SessionSetPermissionModeParamsSchema,
  SessionSendParamsSchema,
  SessionSendResultSchema,
  SessionStartParamsSchema,
  SessionStartResultSchema,
} from './methods.ts';
import {
  ToolchainDetectParamsSchema,
  ToolchainDetectResultSchema,
  ToolDetectionSchema,
  ToolIdSchema,
} from './toolchain.ts';
import {
  ErrorEnvelopeSchema,
  EventEnvelopeSchema,
  RequestEnvelopeSchema,
  ResponseEnvelopeSchema,
  SidecarEventSchema,
  SidecarOutboundSchema,
  WireErrorCodeSchema,
  WireErrorSchema,
} from './protocol.ts';
import {
  AuthStateSchema,
  ModelDescriptorSchema,
  PathOverrideIssueSchema,
  ProviderCapabilitiesSchema,
  ProviderDetectionSchema,
  ProviderErrorCodeSchema,
  ProviderSummarySchema,
} from './provider.ts';
import {
  FileEditOperationSchema,
  PermissionGrantScopeSchema,
  PermissionOutcomeSchema,
  PermissionPreviewSchema,
  SessionEventSchema,
  TurnEndReasonSchema,
} from './session-events.ts';

/**
 * The schemas the Rust shell gets generated types for, by Rust type name. Order matters only for
 * readability of the generated file. A schema used inside another one is emitted once and
 * referenced by name.
 */
export const RUST_EXPORTS: readonly (readonly [string, z.ZodType])[] = [
  ['AuthState', AuthStateSchema],
  ['ProviderErrorCode', ProviderErrorCodeSchema],
  ['PathOverrideIssue', PathOverrideIssueSchema],
  ['ProviderDetection', ProviderDetectionSchema],
  ['ProviderCapabilities', ProviderCapabilitiesSchema],
  ['ModelDescriptor', ModelDescriptorSchema],
  ['ProviderSummary', ProviderSummarySchema],
  ['FileEditOperation', FileEditOperationSchema],
  ['TurnEndReason', TurnEndReasonSchema],
  ['PermissionPreview', PermissionPreviewSchema],
  ['PermissionOutcome', PermissionOutcomeSchema],
  ['PermissionGrantScope', PermissionGrantScopeSchema],
  ['SessionEvent', SessionEventSchema],
  ['MethodName', MethodNameSchema],
  ['ProvidersListResult', ProvidersListResultSchema],
  ['ToolId', ToolIdSchema],
  ['ToolDetection', ToolDetectionSchema],
  ['ToolchainDetectParams', ToolchainDetectParamsSchema],
  ['ToolchainDetectResult', ToolchainDetectResultSchema],
  ['ProvidersDetectParams', ProvidersDetectParamsSchema],
  ['ProvidersDetectResult', ProvidersDetectResultSchema],
  ['ProvidersModelsParams', ProvidersModelsParamsSchema],
  ['ProvidersModelsResult', ProvidersModelsResultSchema],
  ['SessionStartParams', SessionStartParamsSchema],
  ['SessionStartResult', SessionStartResultSchema],
  ['SessionSendParams', SessionSendParamsSchema],
  ['SessionSendResult', SessionSendResultSchema],
  ['SessionRefParams', SessionRefParamsSchema],
  ['PermissionDecision', PermissionDecisionSchema],
  ['SessionPermissionReplyParams', SessionPermissionReplyParamsSchema],
  ['SessionSetModelParams', SessionSetModelParamsSchema],
  ['SessionSetPermissionModeParams', SessionSetPermissionModeParamsSchema],
  ['GrantKind', GrantKindSchema],
  ['GrantsIssueParams', GrantsIssueParamsSchema],
  ['GrantsIssueResult', GrantsIssueResultSchema],
  ['DevServerState', DevServerStateSchema],
  ['PackageManagerRunner', PackageManagerRunnerSchema],
  ['DevServerFailureCode', DevServerFailureCodeSchema],
  ['DevServerFailure', DevServerFailureSchema],
  ['DevServerStatus', DevServerStatusSchema],
  ['DevServerRefParams', DevServerRefParamsSchema],
  ['WireErrorCode', WireErrorCodeSchema],
  ['WireError', WireErrorSchema],
  ['RequestEnvelope', RequestEnvelopeSchema],
  ['ResponseEnvelope', ResponseEnvelopeSchema],
  ['ErrorEnvelope', ErrorEnvelopeSchema],
  ['SidecarEvent', SidecarEventSchema],
  ['EventEnvelope', EventEnvelopeSchema],
  ['SidecarOutbound', SidecarOutboundSchema],
];
