import type { ToolDetection } from '@frisket/contracts';
import { useCallback, useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { messageOf } from '../settings/message.ts';

export type ToolchainState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly tools: readonly ToolDetection[] }
  | { readonly status: 'failed' };

/** Ask the sidecar which of Node, Bun and Git are installed; `retry` asks again. */
export function useToolchain(client: SidecarClient): { state: ToolchainState; retry: () => void } {
  const [state, setState] = useState<ToolchainState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    client
      .request('toolchain.detect', {}, controller.signal)
      .then(({ tools }) => {
        if (!controller.signal.aborted) setState({ status: 'ready', tools });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'failed' });
      });
    return () => {
      controller.abort();
    };
  }, [client, attempt]);
  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((value) => value + 1);
  }, []);
  return { state, retry };
}

export type FolderCheckState =
  | { readonly status: 'idle' }
  | { readonly status: 'checking' }
  | { readonly status: 'ok' }
  | { readonly status: 'failed'; readonly message: string };

/**
 * Asks the sidecar to check the saved projects folder (it exists, is a folder, Frisket can write
 * to it), each time the screen opens on one and each time it changes. A folder chosen earlier can
 * have been deleted or locked since, so it is never trusted without this answer.
 */
export function useSavedFolderCheck(
  client: SidecarClient,
  folder: string | null,
  active: boolean,
  saves: number,
): FolderCheckState {
  const [state, setState] = useState<FolderCheckState>({ status: 'idle' });
  useEffect(() => {
    if (!active || folder === null) {
      setState({ status: 'idle' });
      return undefined;
    }
    const controller = new AbortController();
    setState({ status: 'checking' });
    client
      .request('projects.checkFolder', {}, controller.signal)
      .then(() => {
        if (!controller.signal.aborted) setState({ status: 'ok' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'failed', message: messageOf(error) });
      });
    return () => {
      controller.abort();
    };
  }, [client, folder, active, saves]);
  return state;
}
