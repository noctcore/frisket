import { FirstBoot } from './features/first-boot/FirstBoot.tsx';
import { defaultTransport, SidecarClient } from './lib/sidecar-client.ts';

const client = new SidecarClient(defaultTransport());

export function App() {
  return <FirstBoot client={client} />;
}
