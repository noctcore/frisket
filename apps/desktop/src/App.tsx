import { lazy, Suspense } from 'react';

import { FirstBoot } from './features/first-boot/FirstBoot.tsx';
import { defaultTransport, SidecarClient } from './lib/sidecar-client.ts';

const client = new SidecarClient(defaultTransport());

// The component kit exists only in dev builds: `import.meta.env.DEV` is false in a release build,
// so the bundler drops the kit and this import entirely.
const KitScreen = import.meta.env.DEV
  ? lazy(async () => ({ default: (await import('./kit/KitScreen.tsx')).KitScreen }))
  : null;

function wantsKit(): boolean {
  return new URLSearchParams(window.location.search).has('kit');
}

export function App() {
  if (KitScreen !== null && wantsKit()) {
    return (
      <Suspense fallback={null}>
        <KitScreen />
      </Suspense>
    );
  }
  return <FirstBoot client={client} />;
}
