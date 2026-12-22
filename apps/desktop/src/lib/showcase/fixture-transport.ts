import {
  type DevServerStatus,
  type ElementComment,
  type MethodName,
  type Proposal,
  type Settings,
  SettingsPatchSchema,
} from '@frisket/contracts';

import { SidecarRequestError, type SidecarTransport } from '../transport.ts';
import {
  SHOWCASE_APPLY_COMMIT,
  SHOWCASE_COMMENT,
  SHOWCASE_DETECTION,
  SHOWCASE_NOW,
  SHOWCASE_PROJECT_ID,
  SHOWCASE_PROJECTS,
  SHOWCASE_PROOF_PORT,
  SHOWCASE_PROPOSAL,
  showcaseManifest,
  showcaseSettings,
} from './fixture-data.ts';
import type { ShowcaseMode } from './mode.ts';

const RUNNING: DevServerStatus = {
  projectId: SHOWCASE_PROJECT_ID,
  state: 'running',
  url: `http://127.0.0.1:${String(SHOWCASE_PROOF_PORT)}/`,
  port: SHOWCASE_PROOF_PORT,
  restarts: 0,
  packageManager: 'pnpm',
  failure: null,
};

/** The parameters the fixture reads; the client has already checked them against the contract. */
interface Params {
  projectId?: unknown;
  show?: unknown;
  element?: unknown;
  text?: unknown;
  resolved?: unknown;
  commentId?: unknown;
}

/**
 * A sidecar that answers from fixed demo data, for the showcase captures (`pnpm showcase`). It
 * keeps the comments and the proposal in memory so the screens behave as they do with the real
 * sidecar, and refuses what a capture never needs. Only the dev build can reach it.
 */
export function createFixtureTransport({ theme, proposalWaiting }: ShowcaseMode): SidecarTransport {
  let settings = showcaseSettings(theme);
  let comments: ElementComment[] = [SHOWCASE_COMMENT];
  let proposals: Proposal[] = proposalWaiting ? [SHOWCASE_PROPOSAL] : [];

  const answer = (method: MethodName, params: Params): unknown => {
    switch (method) {
      case 'providers.list':
        return {
          providers: [
            {
              providerId: 'claude',
              displayName: 'Claude CLI',
              capabilities: {
                streaming: true,
                interrupt: true,
                resume: true,
                fileEdits: true,
                costReporting: true,
                images: true,
                permissions: true,
                switchModel: true,
              },
            },
          ],
        };
      case 'providers.detect':
        return { providers: [SHOWCASE_DETECTION] };
      case 'providers.models':
        return {
          models: [
            { id: 'sonnet', displayName: 'Sonnet', isDefault: true },
            { id: 'opus', displayName: 'Opus', isDefault: false },
          ],
        };
      case 'toolchain.detect':
        return {
          tools: [
            { toolId: 'node', displayName: 'Node.js', installed: true, version: '22.18.0' },
            { toolId: 'bun', displayName: 'Bun', installed: true, version: '1.4.0' },
            { toolId: 'git', displayName: 'Git', installed: true, version: '2.50.1' },
          ],
        };
      case 'settings.get':
        return { settings, recovery: null };
      case 'settings.update': {
        // A folder or a path is a grant from a native dialog, which a capture never opens.
        const values = SettingsPatchSchema.omit({ projectsFolder: true, claudePath: true }).parse(
          params,
        );
        settings = { ...settings, ...(JSON.parse(JSON.stringify(values)) as Partial<Settings>) };
        return { settings };
      }
      case 'projects.checkFolder':
        return {};
      case 'projects.list':
        return { projects: SHOWCASE_PROJECTS };
      case 'projects.open':
      case 'projects.rename': {
        const project =
          SHOWCASE_PROJECTS.find((entry) => entry.id === params.projectId) ?? SHOWCASE_PROJECTS[0];
        if (project === undefined) throw new Error('no showcase project');
        return { project, manifest: showcaseManifest(project) };
      }
      case 'devserver.start':
      case 'devserver.status':
      case 'devserver.stop':
        return { status: RUNNING };
      case 'transcripts.read':
        return { lines: [], skippedLines: 0 };
      case 'session.start':
        return { sessionId: 'showcase-session' };
      case 'session.setPermissionMode':
      case 'session.setModel':
        return {};
      case 'proposals.list':
        return { proposals };
      case 'proposals.compare':
        return { proposal: { ...SHOWCASE_PROPOSAL, view: params.show } };
      case 'proposals.apply':
        proposals = [];
        return { commit: SHOWCASE_APPLY_COMMIT };
      case 'proposals.discard':
        proposals = [];
        return {};
      case 'comments.list':
        return { comments };
      case 'comments.add': {
        const comment: ElementComment = {
          id: `showcase-comment-${String(comments.length + 1)}`,
          element: params.element as ElementComment['element'],
          text: String(params.text),
          createdAt: SHOWCASE_NOW,
          sentAt: null,
          resolvedAt: null,
        };
        comments = [...comments, comment];
        return { comment };
      }
      case 'comments.resolve': {
        const resolvedAt = params.resolved === true ? SHOWCASE_NOW : null;
        comments = comments.map((c) => (c.id === params.commentId ? { ...c, resolvedAt } : c));
        const comment = comments.find((c) => c.id === params.commentId);
        if (comment === undefined) throw unsupported(method);
        return { comment };
      }
      case 'comments.remove':
        comments = comments.filter((c) => c.id !== params.commentId);
        return {};
      default:
        throw unsupported(method);
    }
  };

  return {
    name: 'showcase-fixture',
    request(method, params) {
      try {
        return Promise.resolve(answer(method, (params ?? {}) as Params));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}

function unsupported(method: string): SidecarRequestError {
  return new SidecarRequestError('invalid-input', `showcase fixture does not answer ${method}`);
}
