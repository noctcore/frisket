import { useNavigate, useRouteContext } from '@tanstack/react-router';

import { FirstBoot } from '../../features/first-boot/FirstBoot.tsx';

/**
 * First boot inside the setup layout. Continue goes back through the start route, so the boot
 * decision (onboarding or home) stays in one place.
 */
export function FirstBootScreen() {
  const { client } = useRouteContext({ from: '__root__' });
  const navigate = useNavigate();
  return (
    <FirstBoot
      client={client}
      onContinue={() => {
        void navigate({ to: '/', replace: true });
      }}
    />
  );
}
