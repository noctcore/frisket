import type { ProviderDetection } from '@frisket/contracts';
import { useCallback, useEffect, useState } from 'react';

import { useToast } from '../../components/index.ts';
import { openExternal } from '../../lib/open-external.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { CLAUDE_LOGIN_DOC_URL, type DesktopOs, detectOs } from './install-commands.ts';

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
        if (controller.signal.aborted) return;
        // The raw problem text goes to the console only: it can carry a process error and a path.
        for (const provider of result.providers) {
          if (provider.problems.length > 0) {
            console.warn(`${provider.displayName} CLI detection reported:`, provider.problems);
          }
        }
        setState({ status: 'ready', providers: result.providers });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        console.warn('Claude CLI detection failed:', message);
        setState({ status: 'failed', message });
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

export function platformString(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return nav.userAgentData?.platform ?? nav.platform;
}

/** The system to show install steps for: this one by default, switchable. */
export function useInstallOs(): [DesktopOs, (os: DesktopOs) => void] {
  return useState<DesktopOs>(() => detectOs(platformString()));
}

/** Copies a command and says so in a toast, or says how to copy it by hand. */
export function useCopyCommand(): (command: string) => void {
  const toast = useToast();
  return useCallback(
    (command: string) => {
      const failed = () =>
        toast.show({
          title: 'Could not copy',
          description: 'Select the command and copy it by hand.',
          tone: 'warn',
        });
      // `clipboard` is missing outside a secure context; typed as always present, so check it.
      const clipboard = navigator.clipboard as Clipboard | undefined;
      if (clipboard === undefined) {
        failed();
        return;
      }
      clipboard
        .writeText(command)
        .then(() => toast.show({ title: 'Command copied', tone: 'pass' }), failed);
    },
    [toast],
  );
}

/** Opens the page on how Frisket uses the Claude login in the system browser. */
export function useOpenLoginDoc(): () => void {
  const toast = useToast();
  return useCallback(() => {
    openExternal(CLAUDE_LOGIN_DOC_URL).catch(() => {
      toast.show({
        title: 'Could not open the browser',
        description: CLAUDE_LOGIN_DOC_URL,
        tone: 'warn',
      });
    });
  }, [toast]);
}
