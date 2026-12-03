import { useRouteContext } from '@tanstack/react-router';

import { FirstBoot } from '../../features/first-boot/FirstBoot.tsx';

/** First boot inside the setup layout, with the app's sidecar client. */
export function FirstBootScreen() {
  const { client } = useRouteContext({ from: '__root__' });
  return <FirstBoot client={client} />;
}
