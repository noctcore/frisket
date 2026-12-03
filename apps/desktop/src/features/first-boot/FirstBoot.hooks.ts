import type { ProviderDetection } from '@frisket/contracts';
import { useCallback, useEffect, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';

export type DetectionState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly providers: readonly ProviderDetection[] }
  | { readonly status: 'failed'; readonly message: string };

/** Ask the sidecar which providers are installed and signed in; `retry` asks again. */
export function useProviderDetection(client: SidecarClient): {
  state: DetectionState;
  retry: () => void;
} {
  const [state, setState] = useState<DetectionState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    client
      .request('providers.detect', {}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setState({ status: 'ready', providers: result.providers });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({
            status: 'failed',
            message: error instanceof Error ? error.message : String(error),
          });
        }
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
