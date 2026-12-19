import { useCallback, useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';

/** When to look again after a turn ended: its change is captured just after the turn. */
const RECHECK_MS = [0, 1_000, 3_000] as const;

/**
 * Whether a proposal waits in the project, so the command field can say why it cannot send
 * before the sidecar refuses. It lists the proposals when the project opens and again after each
 * turn ends (`endedTurn` names the last ended turn, empty while none has); `recheck` lists them again, such as after a refused send.
 * Unknown (the list failed) counts as not waiting: the sidecar still refuses a turn while one
 * waits.
 */
export function useProposalWaiting(
  client: SidecarClient,
  projectId: string,
  endedTurn: string,
): { readonly waiting: boolean; readonly recheck: () => void } {
  const [waiting, setWaiting] = useState(false);
  const [asked, setAsked] = useState(0);
  const recheck = useCallback(() => {
    setAsked((count) => count + 1);
  }, []);

  useEffect(() => {
    let live = true;
    const list = () => {
      client
        .request('proposals.list', { projectId })
        .then(({ proposals }) => {
          if (live) setWaiting(proposals.length > 0);
        })
        .catch(() => {
          // Unknown: the sidecar's own refusal still holds the next turn back.
        });
    };
    // Once when the project opens; after a turn, again while its change is being captured.
    const delays = endedTurn === '' ? [0] : RECHECK_MS;
    const timers = delays.map((ms) => window.setTimeout(list, ms));
    return () => {
      live = false;
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [client, projectId, endedTurn, asked]);

  return { waiting, recheck };
}
