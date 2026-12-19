import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';

import { panelOn } from '../../app/stages.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { proposalStoreFor } from './proposal-store.ts';

/**
 * Opens the project's proposal for review from anywhere in the project: goes to the Design
 * stage, where the proposal panel lives, keeping the open rail panel when Design has it, and
 * moves focus to the panel.
 */
export function useReviewProposal(
  client: SidecarClient,
  projectId: string | undefined,
  panel: string | undefined,
): () => void {
  const navigate = useNavigate();
  return useCallback(() => {
    if (projectId === undefined) return;
    proposalStoreFor(client).requestFocus(projectId);
    void navigate({
      to: '/projects/$projectId/$stage',
      params: { projectId, stage: 'design' },
      search: { panel: panelOn('design', panel) },
    });
  }, [client, navigate, panel, projectId]);
}
