import { useNavigate, useRouteContext } from '@tanstack/react-router';

import { FirstBoot } from '../../features/first-boot/FirstBoot.tsx';
import { useDefaultProviderId } from './FirstBootScreen.hooks.ts';

/**
 * First boot inside the setup layout. Continue goes back through the start route, so the boot
 * decision (onboarding or home) stays in one place. It checks the same provider the boot
 * decision checked.
 */
export function FirstBootScreen() {
  const { client } = useRouteContext({ from: '__root__' });
  const navigate = useNavigate();
  const providerId = useDefaultProviderId(client);
  return (
    <FirstBoot
      client={client}
      providerId={providerId}
      onContinue={() => {
        void navigate({ to: '/', replace: true });
      }}
      onSetPath={() => {
        void navigate({ to: '/settings', search: { section: 'agent' } });
      }}
    />
  );
}
