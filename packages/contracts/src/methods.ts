import { z } from 'zod';

import {
  DevServerRefParamsSchema,
  DevServerStartResultSchema,
  DevServerStatusResultSchema,
  DevServerStopResultSchema,
} from './devserver.ts';
import { GrantIdSchema, GrantsIssueParamsSchema, GrantsIssueResultSchema } from './grants.ts';
import { AbsolutePathSchema } from './paths.ts';
import { pngSize } from './png.ts';
import {
  CommentRequestsSchema,
  SelectionContextSchema,
  TURN_IMAGES_MAX,
  TURN_TEXT_MAX_CHARS,
  TurnImageSchema,
} from './selection-request.ts';
import {
  CommentResultSchema,
  CommentsAddParamsSchema,
  CommentsListParamsSchema,
  CommentsListResultSchema,
  CommentsMarkSentParamsSchema,
  CommentsMarkSentResultSchema,
  CommentsRemoveParamsSchema,
  CommentsRemoveResultSchema,
  CommentsResolveParamsSchema,
} from './comments.ts';
import {
  ModelDescriptorSchema,
  ProviderDetectionSchema,
  ProviderIdSchema,
  ProviderSummarySchema,
} from './provider.ts';
import {
  ProjectRefParamsSchema,
  ProjectsCheckFolderParamsSchema,
  ProjectsCheckFolderResultSchema,
  ProjectsCreateParamsSchema,
  ProjectsCreateResultSchema,
  ProjectsListParamsSchema,
  ProjectsListResultSchema,
  ProjectsOpenResultSchema,
  ProjectsReadFileParamsSchema,
  ProjectsReadFileResultSchema,
  ProjectsUpdateOverlayResultSchema,
  ProjectsRemoveResultSchema,
  ProjectsRenameParamsSchema,
  ProjectsRenameResultSchema,
} from './projects.ts';
import { ToolchainDetectParamsSchema, ToolchainDetectResultSchema } from './toolchain.ts';
import { ProjectIdSchema } from './project-manifest.ts';
import {
  ProposalRefParamsSchema,
  ProposalsApplyResultSchema,
  ProposalsCompareParamsSchema,
  ProposalsCompareResultSchema,
  ProposalsDiscardParamsSchema,
  ProposalsDiscardResultSchema,
  ProposalsListParamsSchema,
  ProposalsListResultSchema,
} from './proposals.ts';
import {
  PermissionModeSchema,
  SettingsGetParamsSchema,
  SettingsGetResultSchema,
  SettingsUpdateParamsSchema,
  SettingsUpdateResultSchema,
} from './settings.ts';
import { TranscriptsReadParamsSchema, TranscriptsReadResultSchema } from './transcripts.ts';

export { AbsolutePathSchema } from './paths.ts';

const EmptySchema = z.object({});

export const ProvidersListParamsSchema = EmptySchema;
export const ProvidersListResultSchema = z.object({ providers: z.array(ProviderSummarySchema) });

/**
 * `candidateGrantId` tests an executable without saving it: a `claude-cli` grant from the shell's
 * file dialog, which the provider validates the same way as a saved override and detects with.
 * Testing does not use the grant up, so the same pick can then be saved. It needs `providerId`.
 */
export const ProvidersDetectParamsSchema = z.object({
  providerId: ProviderIdSchema.optional(),
  candidateGrantId: GrantIdSchema.optional(),
});
export const ProvidersDetectResultSchema = z.object({
  providers: z.array(ProviderDetectionSchema),
});

export const ProvidersModelsParamsSchema = z.object({ providerId: ProviderIdSchema });
export const ProvidersModelsResultSchema = z.object({ models: z.array(ModelDescriptorSchema) });

export const SessionStartParamsSchema = z.object({
  providerId: ProviderIdSchema,
  /** Absolute working directory the agent runs in. */
  cwd: AbsolutePathSchema,
  model: z.string().optional(),
  systemPrompt: z.string().optional(),
  /**
   * The project this session works in. The sidecar then stores the session's transcript in the
   * project, saves the provider's session id in the manifest and resumes it when it can.
   */
  projectId: ProjectIdSchema.optional(),
  /** With a project: start a new conversation instead of continuing the saved one. */
  fresh: z.boolean().optional(),
  /** Which tool calls ask first in this session; the settings' default when left out. */
  permissionMode: PermissionModeSchema.optional(),
});
export const SessionStartResultSchema = z.object({
  sessionId: z.string(),
  /** True when the project had a saved provider session and this session continues it. */
  resumed: z.boolean().optional(),
});

/** Starts one turn. The reply arrives as `session.event` events, not in the result. */
export const SessionSendParamsSchema = z
  .object({
    sessionId: z.string(),
    /** What the person asked. With `selection`, the sidecar builds the prompt around it. */
    text: z.string().min(1).max(TURN_TEXT_MAX_CHARS),
    /** The element the request is about, from the inspector's command field. */
    selection: SelectionContextSchema.optional(),
    /** Images sent with the turn: a selection's crop and the pictures the person attached. */
    images: z.array(TurnImageSchema).max(TURN_IMAGES_MAX).optional(),
    /**
     * Comments pinned to elements, sent together as one request (Send to agent). The sidecar
     * builds the prompt around them; a turn carries comments or a selection, never both.
     */
    comments: CommentRequestsSchema.optional(),
  })
  .refine(
    ({ selection, images, comments }) =>
      comments === undefined || (selection === undefined && images === undefined),
    { error: 'comments go without a selection or images', path: ['comments'] },
  )
  .refine(
    ({ selection, images }) => {
      // A crop names an image of this turn, and has that image's size.
      if (selection?.crop == null) return true;
      const image = images?.[selection.crop.image - 1];
      const size = image === undefined ? null : pngSize(image.data);
      return size?.width === selection.crop.width && size.height === selection.crop.height;
    },
    { error: 'the crop must name an image of this turn with its size', path: ['selection'] },
  );
export const SessionSendResultSchema = z.object({ turnId: z.number().int().min(1) });

/**
 * How the shell answers a permission request: allow this one call, allow this tool in this
 * project folder until the session closes, or deny.
 */
export const PermissionDecisionSchema = z.enum(['allow-once', 'allow-session', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>;

/** Answers one `permission-request` event. Fails with `invalid-input` for an unknown request. */
export const SessionPermissionReplyParamsSchema = z.object({
  sessionId: z.string(),
  requestId: z.string().min(1),
  decision: PermissionDecisionSchema,
  /** Shown to the agent with a deny. */
  reason: z.string().max(1_000).optional(),
});

export const SessionRefParamsSchema = z.object({ sessionId: z.string() });

/**
 * Changes which tool calls ask first in one open session (the composer's mode menu). It applies
 * from the session's next tool call, also in a running turn; a request already waiting keeps
 * waiting for its answer. Switching to `always-ask` forgets the session's earlier approvals.
 */
export const SessionSetPermissionModeParamsSchema = z.object({
  sessionId: z.string(),
  mode: PermissionModeSchema,
});
/**
 * Changes the model of one open session (the composer's model picker). It applies from the
 * session's next turn; a running turn keeps the model it started with. `null` goes back to the
 * provider's default model. Fails with `unsupported` when the provider cannot switch.
 */
export const SessionSetModelParamsSchema = z.object({
  sessionId: z.string(),
  model: z.string().min(1).nullable(),
});
export const AckResultSchema = EmptySchema;

/**
 * Every request the sidecar answers, with its params and result schema. Adding a method is one
 * entry here plus a handler in the sidecar; the Rust and UI sides pick it up from the codegen.
 */
export const METHODS = {
  'providers.list': { params: ProvidersListParamsSchema, result: ProvidersListResultSchema },
  'providers.detect': { params: ProvidersDetectParamsSchema, result: ProvidersDetectResultSchema },
  'providers.models': { params: ProvidersModelsParamsSchema, result: ProvidersModelsResultSchema },
  'session.start': { params: SessionStartParamsSchema, result: SessionStartResultSchema },
  'session.send': { params: SessionSendParamsSchema, result: SessionSendResultSchema },
  'session.interrupt': { params: SessionRefParamsSchema, result: AckResultSchema },
  'session.close': { params: SessionRefParamsSchema, result: AckResultSchema },
  'session.setPermissionMode': {
    params: SessionSetPermissionModeParamsSchema,
    result: AckResultSchema,
  },
  'session.setModel': { params: SessionSetModelParamsSchema, result: AckResultSchema },
  'toolchain.detect': {
    params: ToolchainDetectParamsSchema,
    result: ToolchainDetectResultSchema,
  },
  'settings.get': { params: SettingsGetParamsSchema, result: SettingsGetResultSchema },
  'settings.update': { params: SettingsUpdateParamsSchema, result: SettingsUpdateResultSchema },
  'projects.checkFolder': {
    params: ProjectsCheckFolderParamsSchema,
    result: ProjectsCheckFolderResultSchema,
  },
  'projects.create': { params: ProjectsCreateParamsSchema, result: ProjectsCreateResultSchema },
  'projects.list': { params: ProjectsListParamsSchema, result: ProjectsListResultSchema },
  'projects.open': { params: ProjectRefParamsSchema, result: ProjectsOpenResultSchema },
  'projects.rename': { params: ProjectsRenameParamsSchema, result: ProjectsRenameResultSchema },
  'projects.remove': { params: ProjectRefParamsSchema, result: ProjectsRemoveResultSchema },
  'projects.readFile': {
    params: ProjectsReadFileParamsSchema,
    result: ProjectsReadFileResultSchema,
  },
  'projects.updateOverlay': {
    params: ProjectRefParamsSchema,
    result: ProjectsUpdateOverlayResultSchema,
  },
  'transcripts.read': { params: TranscriptsReadParamsSchema, result: TranscriptsReadResultSchema },
  'session.permission-reply': {
    params: SessionPermissionReplyParamsSchema,
    result: AckResultSchema,
  },
  'proposals.list': { params: ProposalsListParamsSchema, result: ProposalsListResultSchema },
  'proposals.apply': { params: ProposalRefParamsSchema, result: ProposalsApplyResultSchema },
  'proposals.discard': {
    params: ProposalsDiscardParamsSchema,
    result: ProposalsDiscardResultSchema,
  },
  'proposals.compare': {
    params: ProposalsCompareParamsSchema,
    result: ProposalsCompareResultSchema,
  },
  'grants.issue': { params: GrantsIssueParamsSchema, result: GrantsIssueResultSchema },
  'devserver.start': { params: DevServerRefParamsSchema, result: DevServerStartResultSchema },
  'devserver.stop': { params: DevServerRefParamsSchema, result: DevServerStopResultSchema },
  'devserver.status': { params: DevServerRefParamsSchema, result: DevServerStatusResultSchema },
  'comments.list': { params: CommentsListParamsSchema, result: CommentsListResultSchema },
  'comments.add': { params: CommentsAddParamsSchema, result: CommentResultSchema },
  'comments.resolve': { params: CommentsResolveParamsSchema, result: CommentResultSchema },
  'comments.remove': { params: CommentsRemoveParamsSchema, result: CommentsRemoveResultSchema },
  'comments.markSent': {
    params: CommentsMarkSentParamsSchema,
    result: CommentsMarkSentResultSchema,
  },
} as const;

export type MethodName = keyof typeof METHODS;
export type MethodParams<M extends MethodName> = z.input<(typeof METHODS)[M]['params']>;
export type MethodResult<M extends MethodName> = z.output<(typeof METHODS)[M]['result']>;

export const METHOD_NAMES = Object.keys(METHODS) as [MethodName, ...MethodName[]];
export const MethodNameSchema = z.enum(METHOD_NAMES);

export function isMethodName(value: string): value is MethodName {
  return Object.hasOwn(METHODS, value);
}

/**
 * Methods only the shell may send. The shell never relays them from the webview (Tauri's
 * `sidecar_request` and the dev bridge refuse them), so a grant always comes from a native dialog.
 */
export const SHELL_ONLY_METHODS: readonly MethodName[] = ['grants.issue'];

export function isShellOnlyMethod(method: string): boolean {
  return (SHELL_ONLY_METHODS as readonly string[]).includes(method);
}
