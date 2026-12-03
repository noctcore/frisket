import { useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';

import { useProviderDetection } from '../../features/first-boot/FirstBoot.hooks.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useSettings } from '../../lib/use-settings.ts';
import type { BootGate } from '../boot-gate.ts';
import { BOOT_ROUTES, bootState } from '../boot.ts';

/** How long the start screen waits for detection and settings before offering Retry. */
export const BOOT_TIMEOUT_MS = 15_000;

export interface BootProgress {
  /** True once the wait passed {@link BOOT_TIMEOUT_MS} with an answer still missing. */
  readonly timedOut: boolean;
  readonly retry: () => void;
}

/**
 * Detects the CLI and reads the settings, and only once both have answered replaces the start
 * route with where the app should open: `next` (the screen a reload started on) when everything
 * is ready, else first boot or onboarding. Settings that fail to load count as none, so the
 * person lands in onboarding instead of on a dead end. A sidecar that never answers shows Retry
 * after {@link BOOT_TIMEOUT_MS}; a late answer still moves on.
 */
export function useBoot(client: SidecarClient, gate: BootGate, next?: string): BootProgress {
  const { state: detection, retry: retryDetection } = useProviderDetection(client);
  const { state: settingsState, reload } = useSettings(client);
  const router = useRouter();
  const [timedOut, setTimedOut] = useState(false);
  const settled =
    detection.status !== 'loading' &&
    settingsState.status !== 'idle' &&
    settingsState.status !== 'loading';

  useEffect(() => {
    if (settled || timedOut) return undefined;
    const timer = setTimeout(() => {
      setTimedOut(true);
    }, BOOT_TIMEOUT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [settled, timedOut]);

  useEffect(() => {
    if (!settled) return;
    const providers = detection.status === 'ready' ? detection.providers : null;
    const settings = settingsState.status === 'ready' ? settingsState.settings : null;
    const state = bootState({ providers, settings });
    gate.markDone();
    if (state === 'ready' && next !== undefined) {
      void router.navigate({ href: next, replace: true });
    } else {
      void router.navigate({ to: BOOT_ROUTES[state], replace: true });
    }
  }, [settled, detection, settingsState, gate, next, router]);

  const retry = useCallback(() => {
    setTimedOut(false);
    retryDetection();
    reload();
  }, [retryDetection, reload]);

  return { timedOut, retry };
}
