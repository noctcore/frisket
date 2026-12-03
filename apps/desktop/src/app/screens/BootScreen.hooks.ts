import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';

import { useProviderDetection } from '../../features/first-boot/FirstBoot.hooks.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { type BootSettings, bootRoute } from '../boot.ts';

/**
 * Detects the CLI, then replaces the start route with where the app should open. Settings are
 * read through the settings store once it lands; until then there are none, so a usable CLI
 * leads to onboarding.
 */
export function useBoot(client: SidecarClient, settings: BootSettings | null = null): void {
  const { state } = useProviderDetection(client);
  const navigate = useNavigate();
  useEffect(() => {
    if (state.status === 'loading') return;
    const providers = state.status === 'ready' ? state.providers : null;
    void navigate({ to: bootRoute({ providers, settings }), replace: true });
  }, [state, settings, navigate]);
}
