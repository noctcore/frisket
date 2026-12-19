import { DEV_SERVER_LAST_LINES, type DevServerStatus } from '@frisket/contracts';
import { useCallback, useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { devServerLeases } from './dev-server-leases.ts';

export interface DevServerView {
  /** The latest status, or null until the first one arrives. */
  readonly status: DevServerStatus | null;
  /** The last lines the install or the server wrote, oldest first. */
  readonly log: readonly string[];
  /** Why a request to the sidecar failed, or null. */
  readonly requestError: string | null;
  /** Stop and start the server again, after a failure. */
  readonly restart: () => void;
}

interface Tracked {
  readonly projectId: string;
  readonly status: DevServerStatus | null;
  readonly log: readonly string[];
  readonly requestError: string | null;
}

const empty = (projectId: string): Tracked => ({
  projectId,
  status: null,
  log: [],
  requestError: null,
});

/** The tracked state when it belongs to `projectId`, else an empty one for it. */
const freshFor = (state: Tracked, projectId: string): Tracked =>
  state.projectId === projectId ? state : empty(projectId);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Runs the project's dev server while the calling screen is mounted, and follows its status and
 * log through the sidecar's pushed events.
 */
export function useDevServer(client: SidecarClient, projectId: string): DevServerView {
  const [tracked, setTracked] = useState<Tracked>(() => empty(projectId));
  useEffect(() => {
    const fresh = (state: Tracked): Tracked => freshFor(state, projectId);
    let live = true;
    let heard = false;
    const fail = (error: unknown): void => {
      if (live) setTracked((state) => ({ ...fresh(state), requestError: messageOf(error) }));
    };
    const unsubscribe = client.subscribe((message) => {
      if (message.kind !== 'event') return;
      const { event } = message;
      if (event.type === 'devserver.status' && event.status.projectId === projectId) {
        heard = true;
        setTracked((state) => ({ ...fresh(state), status: event.status, requestError: null }));
      } else if (event.type === 'devserver.log' && event.projectId === projectId) {
        setTracked((state) => {
          const current = fresh(state);
          return { ...current, log: [...current.log, event.line].slice(-DEV_SERVER_LAST_LINES) };
        });
      }
    });
    const release = devServerLeases(client).acquire(projectId, fail);
    // Seeds the status for a server that was already running; a pushed status wins.
    client
      .request('devserver.status', { projectId })
      .then(({ status }) => {
        if (live && !heard) setTracked((state) => ({ ...fresh(state), status }));
      })
      .catch(fail);
    return () => {
      live = false;
      unsubscribe();
      release();
    };
  }, [client, projectId]);

  const restart = useCallback(() => {
    setTracked(empty(projectId));
    devServerLeases(client)
      .restart(projectId)
      .catch((error: unknown) => {
        setTracked((state) => ({ ...state, requestError: messageOf(error) }));
      });
  }, [client, projectId]);

  const current = freshFor(tracked, projectId);
  return {
    status: current.status,
    log: current.log,
    requestError: current.requestError,
    restart,
  };
}
