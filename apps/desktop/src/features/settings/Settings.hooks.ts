import type { ProviderDetection, Settings, SettingsPatch } from '@frisket/contracts';
import { type FocusEvent, type RefObject, useCallback, useRef, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';

import { messageOf } from './message.ts';

export type SaveState =
  | { readonly status: 'idle' }
  | { readonly status: 'saving' }
  | { readonly status: 'saved' }
  | { readonly status: 'failed'; readonly message: string };

/**
 * Saves each change as it is made and tracks the latest save for the status line. Resolves true
 * when the save went through, so a caller can follow up (such as re-checking the CLI).
 */
export function useAutosave(update: (patch: SettingsPatch) => Promise<Settings>): {
  saveState: SaveState;
  save: (patch: SettingsPatch) => Promise<boolean>;
} {
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' });
  const latest = useRef(0);
  const save = useCallback(
    async (patch: SettingsPatch) => {
      latest.current += 1;
      const attempt = latest.current;
      setSaveState({ status: 'saving' });
      try {
        await update(patch);
        if (attempt === latest.current) setSaveState({ status: 'saved' });
        return true;
      } catch (error) {
        if (attempt === latest.current)
          setSaveState({ status: 'failed', message: messageOf(error) });
        return false;
      }
    },
    [update],
  );
  return { saveState, save };
}

/** A path test; every state but idle names the path it is about, so a result never outlives it. */
export type PathTest =
  | { readonly status: 'idle' }
  | { readonly status: 'testing'; readonly path: string }
  | {
      readonly status: 'done';
      readonly path: string;
      readonly detection: ProviderDetection | undefined;
    }
  | { readonly status: 'failed'; readonly path: string; readonly message: string };

/**
 * Tries a Claude CLI path without saving it: `providers.detect` with `candidatePath`, which the
 * sidecar validates the same way as a saved path and does not remember.
 */
export function usePathTest(
  client: SidecarClient,
  providerId: string,
): { pathTest: PathTest; test: (path: string) => void; reset: () => void } {
  const [pathTest, setPathTest] = useState<PathTest>({ status: 'idle' });
  const test = useCallback(
    (path: string) => {
      setPathTest({ status: 'testing', path });
      client
        .request('providers.detect', { providerId, candidatePath: path })
        .then(({ providers }) => {
          setPathTest({
            status: 'done',
            path,
            detection: providers.find((detection) => detection.providerId === providerId),
          });
        })
        .catch((error: unknown) => {
          setPathTest({ status: 'failed', path, message: messageOf(error) });
        });
    },
    [client, providerId],
  );
  const reset = useCallback(() => {
    setPathTest({ status: 'idle' });
  }, []);
  return { pathTest, test, reset };
}

/** The text in the path field, starting from the saved path. */
export function usePathDraft(saved: string | null): [string, (value: string) => void] {
  return useState(saved ?? '');
}

/**
 * Saves the path when focus leaves the field, except when it moves to the Test button: Test tries
 * the typed path and must not save it on the way.
 */
export function useSaveOnLeave(commit: () => void): {
  testButton: RefObject<HTMLButtonElement | null>;
  onBlur: (event: FocusEvent<HTMLInputElement>) => void;
} {
  const testButton = useRef<HTMLButtonElement>(null);
  const onBlur = (event: FocusEvent<HTMLInputElement>) => {
    if (event.relatedTarget !== testButton.current) commit();
  };
  return { testButton, onBlur };
}
