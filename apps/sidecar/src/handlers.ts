import {
  type MethodName,
  type MethodResult,
  METHODS,
  ProjectManifestSchema,
  type SessionEvent,
  type Settings,
  type SettingsRecovery,
  type SettingsValuesPatch,
  type ToolDetection,
} from '@frisket/contracts';
import { type ProviderRegistry, type ProviderSession, ProviderError } from '@frisket/providers';
import type { z } from 'zod';

import type { DevServers } from './devserver/dev-servers.ts';
import type { ProjectSessions } from './transcripts/project-sessions.ts';
import type { TranscriptStore } from './transcripts/transcript-store.ts';
import type { GrantStore } from './grants/grant-store.ts';
import { createToolchainDetector } from './toolchain/detect.ts';
import { now } from './clock.ts';
import { createGitPlumbing } from './projects/git.ts';
import type { OpenedProject, ProjectsHost } from './projects/projects-host.ts';
import { readProjectFile } from './projects/read-file.ts';
import { templateSourceFrom } from './projects/template-source.ts';
import { bundledOverlayReader, updateProjectOverlay } from './projects/update-overlay.ts';
import { createProposalStore } from './proposals/proposal-store.ts';
import { createTurnProposals, type TurnProposals } from './proposals/turn-proposals.ts';
import { createCommentStore, type CommentStore } from './comments/comment-store.ts';
import { selectionTurn } from './selection-turn.ts';

type ParsedParams<M extends MethodName> = z.output<(typeof METHODS)[M]['params']>;
type Handler<M extends MethodName> = (params: ParsedParams<M>) => Promise<MethodResult<M>>;
export type Handlers = { readonly [M in MethodName]: Handler<M> };

export interface SessionHost {
  readonly registry: ProviderRegistry;
  readonly sessions: Map<string, ProviderSession>;
  readonly onSessionEvent: (event: SessionEvent) => void;
}

function sessionOf(host: SessionHost, sessionId: string): ProviderSession {
  const session = host.sessions.get(sessionId);
  if (session === undefined) {
    throw new ProviderError('unknown-session', `no open session "${sessionId}"`);
  }
  return session;
}

/** What stored transcripts need: the session recorder and the store the shell reads from. */
export interface TranscriptHost {
  readonly sessions: ProjectSessions;
  readonly store: TranscriptStore;
}

/** The settings the handlers read and update; the sidecar's `SettingsStore` in production. */
export interface SettingsHost {
  current(): Settings;
  recovery(): SettingsRecovery | null;
  update(patch: SettingsValuesPatch): Promise<Settings>;
}

/** A project as the wire carries it; parsing also holds core's manifest to the contract. */
const wireProject = ({ project, manifest }: OpenedProject) => ({
  project,
  manifest: ProjectManifestSchema.parse(manifest),
});

/** One handler per method in the contract. The mapped type fails to compile if one is missing. */
export function createHandlers(
  host: SessionHost,
  settings: SettingsHost,
  projects: ProjectsHost,
  grants: GrantStore,
  devServers: DevServers,
  transcripts: TranscriptHost | undefined,
  turns: TurnProposals = createTurnProposals({
    projects,
    store: createProposalStore({ git: createGitPlumbing(), now }),
    applyDirectly: () => settings.current().proposalMode === 'apply-directly',
  }),
  detectTools: () => Promise<ToolDetection[]> = createToolchainDetector(),
  comments: CommentStore = createCommentStore({ now }),
): Handlers {
  const transcriptsOrThrow = (): TranscriptHost => {
    if (transcripts === undefined) {
      throw new ProviderError('unsupported', 'this sidecar keeps no project transcripts');
    }
    return transcripts;
  };

  return {
    'providers.list': () => Promise.resolve({ providers: host.registry.summaries() }),

    'providers.detect': async ({ providerId, candidateGrantId }) => {
      if (providerId === undefined) {
        if (candidateGrantId !== undefined) {
          throw new ProviderError('invalid-input', 'candidateGrantId needs a providerId');
        }
        return { providers: await host.registry.detectAll() };
      }
      const provider = host.registry.get(providerId);
      // Testing a pick leaves the grant usable, so the same pick can be saved afterwards.
      const candidatePath =
        candidateGrantId === undefined ? undefined : grants.peek(candidateGrantId, 'claude-cli');
      return {
        providers: [await provider.detect(candidatePath === undefined ? {} : { candidatePath })],
      };
    },

    'providers.models': async ({ providerId }) => ({
      models: await host.registry.get(providerId).listModels(),
    }),

    'session.start': async ({
      providerId,
      cwd,
      model,
      systemPrompt,
      projectId,
      fresh,
      permissionMode,
    }) => {
      const provider = host.registry.get(providerId);
      const prepared =
        projectId === undefined
          ? null
          : await transcriptsOrThrow().sessions.prepare(projectId, cwd, providerId, fresh === true);
      const session = await provider.startSession({
        cwd,
        ...(model === undefined ? {} : { model }),
        ...(systemPrompt === undefined ? {} : { systemPrompt }),
        ...(prepared?.resumeSessionId == null ? {} : { resumeSessionId: prepared.resumeSessionId }),
        // The chat's own mode when the composer chose one, else the settings' default.
        permissionMode: permissionMode ?? settings.current().permissionMode,
      });
      // Linked to its project before it is registered, so a failure leaves no live session.
      try {
        await turns.attachSession(session.id, cwd);
      } catch (error) {
        await session.close();
        throw error;
      }
      host.sessions.set(session.id, session);
      // Recording attaches first, so the transcript sees an event before the shell does.
      if (prepared !== null) transcriptsOrThrow().sessions.attach(prepared, session);
      session.onEvent(host.onSessionEvent);
      return { sessionId: session.id, resumed: prepared?.resumeSessionId != null };
    },

    // A turn in a project folder is refused while a proposal waits, and ends as a proposal.
    // A command about a selected element carries its context; the prompt is built here, while
    // the proposal and the transcript keep the command as the person wrote it.
    // Comments sent together (Send to agent) carry each element's context the same way.
    'session.send': async ({ sessionId, text, selection, images, comments: sent }) => {
      const session = sessionOf(host, sessionId);
      const canTakeImages = host.registry.get(session.providerId).capabilities().images;
      const turn = selectionTurn(text, selection, images, canTakeImages, sent);
      const { turnId } = await turns.send(sessionId, session, text, turn.input);
      transcripts?.sessions.recordPrompt(sessionId, turnId, text, turn.selection, turn.comments);
      return { turnId };
    },

    'session.interrupt': async ({ sessionId }) => {
      await sessionOf(host, sessionId).interrupt();
      return {};
    },

    // The session's own mode decides what an answer covers: in the mode that always asks an
    // allow-session counts once, whatever the shell offered.
    'session.permission-reply': ({ sessionId, requestId, decision, reason }) => {
      sessionOf(host, sessionId).replyPermission(requestId, decision, reason);
      return Promise.resolve({});
    },

    'session.setPermissionMode': ({ sessionId, mode }) => {
      sessionOf(host, sessionId).setPermissionMode(mode);
      return Promise.resolve({});
    },

    // Applies from the chat's next turn; a running turn keeps its model.
    'session.setModel': ({ sessionId, model }) => {
      sessionOf(host, sessionId).setModel(model ?? undefined);
      return Promise.resolve({});
    },

    'session.close': async ({ sessionId }) => {
      const session = sessionOf(host, sessionId);
      host.sessions.delete(sessionId);
      transcripts?.sessions.forget(sessionId);
      turns.detachSession(sessionId);
      await session.close();
      return {};
    },

    'toolchain.detect': async () => ({ tools: await detectTools() }),
    'transcripts.read': async ({ projectId }) => {
      const { rootPath } = await projects.locate(projectId);
      return transcriptsOrThrow().store.read(rootPath);
    },

    'settings.get': () =>
      Promise.resolve({ settings: settings.current(), recovery: settings.recovery() }),

    'settings.update': async ({ projectsFolder, claudePath, ...rest }) => {
      // Paths come only from grants. Every grant is checked before any is used up, so a bad one
      // leaves the others usable.
      const folder = projectsFolder ? grants.peek(projectsFolder.grantId, 'projects-folder') : null;
      if (claudePath) grants.peek(claudePath.grantId, 'claude-cli');
      // A projects folder inside a project, or on a network share, is refused before it is saved.
      if (folder !== null) await projects.checkProjectsFolder(folder);
      const values: SettingsValuesPatch = {
        ...rest,
        ...(projectsFolder === undefined
          ? {}
          : {
              projectsFolder:
                projectsFolder === null
                  ? null
                  : grants.consume(projectsFolder.grantId, 'projects-folder'),
            }),
        ...(claudePath === undefined
          ? {}
          : {
              claudePath:
                claudePath === null ? null : grants.consume(claudePath.grantId, 'claude-cli'),
            }),
      };
      // The permission mode here is the default for new chats; an open chat keeps its own mode
      // until its composer changes it (`session.setPermissionMode`).
      return { settings: await settings.update(values) };
    },

    'projects.create': async ({ location, ...rest }) =>
      wireProject(
        await projects.create({
          ...rest,
          location:
            location?.kind === 'picked'
              ? { kind: 'picked', path: grants.consume(location.grantId, 'project-location') }
              : location,
        }),
      ),

    'projects.checkFolder': async () => {
      await projects.checkSavedProjectsFolder();
      return {};
    },

    'projects.list': async () => ({ projects: await projects.list() }),

    'projects.open': async ({ projectId }) => {
      const opened = await projects.open(projectId);
      // A turn that crashed mid way becomes a pending proposal, so the tree stays recoverable.
      await turns.recover(projectId);
      return wireProject(opened);
    },

    'projects.rename': async ({ projectId, name }) =>
      wireProject(await projects.rename(projectId, name)),

    'projects.remove': async ({ projectId }) => {
      // Open sessions stop writing first, and no session starts in the project until the removal
      // is over, so none brings the deleted transcripts back.
      transcripts?.sessions.detachProject(projectId);
      // Its sessions stop ending turns as proposals, which could no longer be listed.
      turns.detachProject(projectId);
      try {
        // Removing forgets the project (the folder stays). Its server stops first, and again
        // after: a start that arrived in between still found the project and must not keep
        // running.
        await devServers.stop(projectId);
        await projects.remove(projectId);
        await devServers.stop(projectId);
      } finally {
        // Again after: a session that started in between was still linked to the project.
        turns.detachProject(projectId);
        transcripts?.sessions.finishRemoval(projectId);
      }
      return {};
    },

    'projects.readFile': async ({ projectId, path }) => ({
      path,
      text: await readProjectFile(await projects.rootOf(projectId), path),
    }),

    // The overlay a project was created with is rewritten from the bundled one; nothing else.
    'projects.updateOverlay': async ({ projectId }) => {
      await updateProjectOverlay(await projects.rootOf(projectId), {
        bundledOverlay: bundledOverlayReader(templateSourceFrom(process.env)),
      });
      return {};
    },

    'proposals.list': async ({ projectId }) => ({ proposals: await turns.list(projectId) }),

    'proposals.apply': ({ projectId, proposalId }) => turns.apply(projectId, proposalId),

    'proposals.discard': async ({ projectId, proposalId, overwrite }) => {
      await turns.discard(projectId, proposalId, overwrite === true);
      return {};
    },

    'proposals.compare': async ({ projectId, proposalId, show }) => ({
      proposal: await turns.compare(projectId, proposalId, show),
    }),

    // Shell only: the shell's relay refuses it from the webview, so every grant follows a pick in
    // a native dialog.
    'grants.issue': ({ kind, path }) => Promise.resolve(grants.issue(kind, path)),

    'devserver.start': async ({ projectId }) => ({ status: await devServers.start(projectId) }),

    'devserver.stop': async ({ projectId }) => ({ status: await devServers.stop(projectId) }),

    'devserver.status': ({ projectId }) =>
      Promise.resolve({ status: devServers.status(projectId) }),

    // Comments live in the project's `.frisket` folder, found from the project id only.
    'comments.list': async ({ projectId }) => ({
      comments: await comments.list(await projects.rootOf(projectId)),
    }),

    'comments.add': async ({ projectId, element, text }) => ({
      comment: await comments.add(await projects.rootOf(projectId), element, text),
    }),

    'comments.resolve': async ({ projectId, commentId, resolved }) => ({
      comment: await comments.resolve(await projects.rootOf(projectId), commentId, resolved),
    }),

    'comments.remove': async ({ projectId, commentId }) => {
      await comments.remove(await projects.rootOf(projectId), commentId);
      return {};
    },

    'comments.markSent': async ({ projectId, commentIds }) => ({
      comments: await comments.markSent(await projects.rootOf(projectId), commentIds),
    }),
  };
}

/** Parse params with the method's schema and run its handler. */
export function dispatch<M extends MethodName>(
  handlers: Handlers,
  method: M,
  params: unknown,
): Promise<MethodResult<M>> {
  const parsed = METHODS[method].params.parse(params) as ParsedParams<M>;
  return handlers[method](parsed);
}
