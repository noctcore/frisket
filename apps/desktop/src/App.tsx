import { RouterProvider } from '@tanstack/react-router';

import { createAppRouter } from './app/router.tsx';
import { ToastProvider } from './components/index.ts';
import { defaultTransport, SidecarClient } from './lib/sidecar-client.ts';

const client = new SidecarClient(defaultTransport());
const router = createAppRouter(client);

export function App() {
  return (
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>
  );
}
