import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useSettings } from '../../lib/use-settings.ts';
import { FALLBACK_PROVIDER_ID } from '../boot.ts';

/** The provider first boot checks: the saved default, or the fallback the boot decision uses. */
export function useDefaultProviderId(client: SidecarClient): string {
  const { state } = useSettings(client);
  return state.status === 'ready' ? state.settings.defaultProviderId : FALLBACK_PROVIDER_ID;
}
