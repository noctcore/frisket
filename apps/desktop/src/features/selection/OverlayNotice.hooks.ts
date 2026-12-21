import { useCallback, useState, useSyncExternalStore } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { type OverlayProtocolStore, overlayProtocolStore } from './overlay-protocol.ts';

export type OverlayUpdatePhase = 'idle' | 'updating' | 'failed';

export interface OverlayNoticeView {
  /** Some proof runs an older overlay, so the project's selection script is out of date. */
  readonly outdated: boolean;
  readonly phase: OverlayUpdatePhase;
  readonly error: string | null;
  update: () => void;
}

/**
 * The notice for a project whose selection script is out of date, and its Update action: the
 * sidecar rewrites that one file from the bundled template, then the proofs reload and the new
 * overlay says it is current.
 */
export function useOverlayNotice(
  client: SidecarClient,
  projectId: string,
  reload: () => void,
  store: OverlayProtocolStore = overlayProtocolStore,
): OverlayNoticeView {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [phase, setPhase] = useState<OverlayUpdatePhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const update = useCallback(() => {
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
  }, [client, projectId, reload]);
  return { outdated: state.legacy.size > 0, phase, error, update };
}
