import { useCallback, useState, useSyncExternalStore } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useAgentChat } from '../agent/AgentPanel.hooks.ts';
import { COMMAND_BLOCKED } from '../inspector/CommandField.hooks.ts';
import { useProposals } from '../proposals/Proposals.hooks.ts';
import { type OverlayProtocolStore, overlayProtocolStore } from './overlay-protocol.ts';

export type OverlayUpdatePhase = 'idle' | 'updating' | 'failed';

export interface OverlayNoticeView {
  /** Some proof runs an older overlay, so the project's selection script is out of date. */
  readonly outdated: boolean;
  readonly phase: OverlayUpdatePhase;
  readonly error: string | null;
  /** Why Update waits (a running turn or a waiting proposal, like a command), or null. */
  readonly blocked: string | null;
  update: () => void;
}

/**
 * The notice for a project whose selection script is out of date, and its Update action: the
 * sidecar rewrites that one file from the bundled template, then the proofs reload and the new
 * overlay says it is current. Like a command it waits while the agent works or a proposal is
 * waiting, so the rewrite never lands inside a proposal that Discard would then revert.
 */
export function useOverlayNotice(
  client: SidecarClient,
  projectId: string,
  cwd: string | null,
  reload: () => void,
  store: OverlayProtocolStore = overlayProtocolStore,
): OverlayNoticeView {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const chat = useAgentChat(client, cwd, projectId, false);
  const waiting = useProposals(client, projectId).proposal !== null;
  const blocked = waiting
    ? COMMAND_BLOCKED.proposal
    : chat.running || chat.sending
      ? COMMAND_BLOCKED.running
      : null;
  const [phase, setPhase] = useState<OverlayUpdatePhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const update = useCallback(() => {
    if (blocked !== null) return;
    setPhase('updating');
    setError(null);
    client.request('projects.updateOverlay', { projectId }).then(
      () => {
        setPhase('idle');
        reload();
      },
      (failure: unknown) => {
        setPhase('failed');
        setError(failure instanceof Error ? failure.message : 'The script could not be updated.');
      },
    );
  }, [blocked, client, projectId, reload]);
  return { outdated: state.legacy.size > 0, phase, error, blocked, update };
}
