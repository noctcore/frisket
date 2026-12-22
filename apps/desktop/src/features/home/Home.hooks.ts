import type { ProjectEntry } from '@frisket/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_PANEL } from '../../app/stages.ts';
import { nowMs } from '../../lib/clock.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import type { Attachment } from '../attachments/Attachments.hooks.ts';
import { setFirstMessage } from '../agent/first-message.ts';
import {
  firstMessage,
  nameFromPrompt,
  type ProjectTypeId,
  SAMPLE_NAME,
  START_TEMPLATE,
} from './copy.ts';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export type RecentProjects =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly projects: readonly ProjectEntry[] }
  | { readonly status: 'failed'; readonly message: string };

/** The recent projects, newest first; `reload` asks again after a failure. */
export function useRecentProjects(client: SidecarClient): {
  recent: RecentProjects;
  reload: () => void;
} {
  const [recent, setRecent] = useState<RecentProjects>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    client
      .request('projects.list', {})
      .then(({ projects }) => {
        if (!live) return;
        const sorted = [...projects].sort(
          (a, b) => Date.parse(b.lastOpenedAt) - Date.parse(a.lastOpenedAt),
        );
        setRecent({ status: 'ready', projects: sorted });
      })
      .catch((error: unknown) => {
        if (live) setRecent({ status: 'failed', message: messageOf(error) });
      });
    return () => {
      live = false;
    };
  }, [client, attempt]);
  const reload = useCallback(() => {
    setRecent({ status: 'loading' });
    setAttempt((count) => count + 1);
  }, []);
  return { recent, reload };
}

export interface StartProject {
  readonly busy: boolean;
  /** Why the last start failed, or null. */
  readonly startError: string | null;
  /** Why the sample project could not open, or null. */
  readonly sampleError: string | null;
  /** Creates a project from the prompt and opens it; the prompt becomes the agent's first message. */
  readonly start: (
    prompt: string,
    type: ProjectTypeId | null,
    model: string | null,
    images?: readonly Attachment[],
  ) => Promise<void>;
  /** Creates the sample project from the bundled template and opens it at the design stage. */
  readonly openSample: () => Promise<void>;
}

/** Starting a project from Home: create, then go to it. */
export function useStartProject(client: SidecarClient): StartProject {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ kind: 'start' | 'sample'; message: string } | null>(
    null,
  );

  const run = useCallback(async (kind: 'start' | 'sample', work: () => Promise<void>) => {
    setBusy(true);
    setFailure(null);
    try {
      await work();
    } catch (error) {
      setFailure({ kind, message: messageOf(error) });
      setBusy(false);
    }
  }, []);

  const start = useCallback(
    (
      prompt: string,
      type: ProjectTypeId | null,
      model: string | null,
      images: readonly Attachment[] = [],
    ) =>
      run('start', async () => {
        const { project } = await client.request('projects.create', {
          name: nameFromPrompt(prompt),
          templateId: START_TEMPLATE,
        });
        // The model and the pictures ride with the first message: the agent panel starts that
        // session on the model and sends the pictures in that first turn.
        setFirstMessage(project.id, firstMessage(prompt, type), model, images);
        await navigate({
          to: '/projects/$projectId/$stage',
          params: { projectId: project.id, stage: project.stage },
          search: { panel: DEFAULT_PANEL },
        });
      }),
    [client, navigate, run],
  );

  const openSample = useCallback(
    () =>
      run('sample', async () => {
        const { project } = await client.request('projects.create', {
          name: SAMPLE_NAME,
          templateId: START_TEMPLATE,
        });
        await navigate({
          to: '/projects/$projectId/$stage',
          params: { projectId: project.id, stage: 'design' },
          search: { panel: DEFAULT_PANEL },
        });
      }),
    [client, navigate, run],
  );

  return {
    busy,
    startError: failure?.kind === 'start' ? failure.message : null,
    sampleError: failure?.kind === 'sample' ? failure.message : null,
    start,
    openSample,
  };
}

/** The time Home was opened, so every "updated" line is worked out against one moment. */
export function useOpenedAt(): number {
  const [openedAt] = useState(() => nowMs());
  return openedAt;
}
