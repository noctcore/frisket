import type { GrantRef, ProviderDetection, Settings, SettingsPatch } from '@frisket/contracts';
import { useCallback, useRef, useState } from 'react';

import { type PickedGrant, pickGrant } from '../../lib/pick-grant.ts';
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

/**
 * A test of a picked CLI; every state but idle names the grant it is about, so a result never
 * outlives the pick it was for.
 */
export type PathTest =
  | { readonly status: 'idle' }
  | { readonly status: 'testing'; readonly grantId: string }
  | {
      readonly status: 'done';
      readonly grantId: string;
      readonly detection: ProviderDetection | undefined;
    }
  | { readonly status: 'failed'; readonly grantId: string; readonly message: string };

/**
 * Tries a picked Claude CLI without saving it: `providers.detect` with `candidateGrantId`, which
 * the sidecar validates the same way as a saved path. Testing does not use the grant up, so the
 * same pick can be saved afterwards.
 */
export function usePathTest(
  client: SidecarClient,
  providerId: string,
): { pathTest: PathTest; test: (candidate: PickedGrant) => void; reset: () => void } {
  const [pathTest, setPathTest] = useState<PathTest>({ status: 'idle' });
  const test = useCallback(
    ({ grantId }: PickedGrant) => {
      setPathTest({ status: 'testing', grantId });
      client
        .request('providers.detect', { providerId, candidateGrantId: grantId })
        .then(({ providers }) => {
          setPathTest({
            status: 'done',
            grantId,
            detection: providers.find((detection) => detection.providerId === providerId),
          });
        })
        .catch((error: unknown) => {
          setPathTest({ status: 'failed', grantId, message: messageOf(error) });
        });
    },
    [client, providerId],
  );
  const reset = useCallback(() => {
    setPathTest({ status: 'idle' });
  }, []);
  return { pathTest, test, reset };
}

/** A pick in progress or its outcome: the grant waiting to be saved, or why picking failed. */
export type Pick =
  | { readonly status: 'none' }
  | { readonly status: 'picked'; readonly candidate: PickedGrant }
  | { readonly status: 'failed'; readonly message: string };

/**
 * Opens the shell's file dialog for the Claude CLI and tests the pick at once. A cancelled dialog
 * keeps whatever was picked before. `save` keeps the pick by its grant and forgets it once saved.
 */
export function useCliPick(
  onPicked: (candidate: PickedGrant) => void,
  onSave: (claudePath: GrantRef | null) => Promise<boolean>,
): {
  pick: Pick;
  choose: () => Promise<void>;
  clear: () => void;
  save: () => Promise<void>;
} {
  const [pick, setPick] = useState<Pick>({ status: 'none' });
  const choose = useCallback(async () => {
    try {
      const candidate = await pickGrant('claude-cli');
      if (candidate === null) return;
      setPick({ status: 'picked', candidate });
      onPicked(candidate);
    } catch (error) {
      setPick({ status: 'failed', message: messageOf(error) });
    }
  }, [onPicked]);
  const clear = useCallback(() => {
    setPick({ status: 'none' });
  }, []);
  const save = useCallback(async () => {
    if (pick.status !== 'picked') return;
    if (await onSave({ grantId: pick.candidate.grantId })) clear();
  }, [pick, onSave, clear]);
  return { pick, choose, clear, save };
}
