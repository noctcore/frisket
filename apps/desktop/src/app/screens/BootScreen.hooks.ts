import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';

import { useProviderDetection } from '../../features/first-boot/FirstBoot.hooks.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useSettings } from '../../lib/use-settings.ts';
import { bootRoute } from '../boot.ts';

/**
 * Detects the CLI and reads the settings, then replaces the start route with where the app
 * should open. Settings that fail to load count as none, so the person lands in onboarding
 * instead of on a dead end; onboarding saves them again.
 */
export function useBoot(client: SidecarClient): void {
  const { state: detection } = useProviderDetection(client);
  const { state: settingsState } = useSettings(client);
  const navigate = useNavigate();
  useEffect(() => {
    if (detection.status === 'loading') return;
    if (settingsState.status === 'idle' || settingsState.status === 'loading') return;
    const providers = detection.status === 'ready' ? detection.providers : null;
    const settings = settingsState.status === 'ready' ? settingsState.settings : null;
    void navigate({ to: bootRoute({ providers, settings }), replace: true });
  }, [detection, settingsState, navigate]);
}
