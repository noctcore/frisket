import { useNavigate, useRouteContext } from '@tanstack/react-router';

import { Onboarding } from '../../features/onboarding/Onboarding.tsx';

/**
 * Onboarding inside the setup layout. Finishing goes back through the start route, so the boot
 * decision (home, or first boot if the CLI went away meanwhile) stays in one place.
 */
export function OnboardingScreen() {
  const { client } = useRouteContext({ from: '__root__' });
  const navigate = useNavigate();
  return (
    <Onboarding
      client={client}
      onFinish={() => {
        void navigate({ to: '/', replace: true });
      }}
      onSetPath={() => {
        void navigate({ to: '/settings', search: { section: 'agent' } });
      }}
    />
  );
}
