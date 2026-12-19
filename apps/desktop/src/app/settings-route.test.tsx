// @vitest-environment happy-dom
import { DEFAULT_SETTINGS, type ProviderDetection, type Settings } from '@frisket/contracts';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { ToastProvider } from '../components/index.ts';
import { DETECTED } from '../features/first-boot/fixtures/claude-detections.ts';
import { SidecarClient } from '../lib/sidecar-client.ts';
import type { SidecarTransport } from '../lib/transport.ts';
import { createAppRouter } from './router.tsx';

const ONBOARDED: Settings = {
  ...DEFAULT_SETTINGS,
  projectsFolder: '/Users/me/Frisket',
  onboarded: true,
};

/** A sidecar that keeps settings in memory, as the real one keeps them on disk. */
function sidecar(detection: ProviderDetection, settings: Settings = ONBOARDED) {
  let current = settings;
  const transport: SidecarTransport = {
    name: 'test',
    request: (method, params) => {
      switch (method) {
        case 'providers.detect':
          return Promise.resolve({ providers: [detection] });
        case 'settings.get':
          return Promise.resolve({ settings: current, recovery: null });
        case 'settings.update':
          current = { ...current, ...(params as Partial<Settings>) };
          return Promise.resolve({ settings: current });
        case 'providers.list':
          return Promise.resolve({ providers: [] });
        case 'providers.models':
          return Promise.resolve({ models: [] });
        default:
          return Promise.reject(new Error(`unexpected ${method}`));
      }
    },
  };
  return new SidecarClient(transport);
}

/** Opens `path` through the boot check, as a reload does, and waits until it has moved on. */
async function open(path: string, client: SidecarClient) {
  const router = createAppRouter(client, createMemoryHistory({ initialEntries: [path] }));
  render(
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>,
  );
  await act(() => router.load());
  await waitFor(() => {
    expect(router.state.location.pathname).not.toBe('/');
    expect(router.state.status).toBe('idle');
  });
  return router;
}

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
  window.localStorage.clear();
});

describe('the settings route', () => {
  it('applies a saved theme to the window on load', async () => {
    await open('/home', sidecar(DETECTED.ready, { ...ONBOARDED, theme: 'dark' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
  });

  it('applies a theme picked in Settings at once, and System hands it back to the OS', async () => {
    await open('/settings?section=appearance', sidecar(DETECTED.ready));
    const user = userEvent.setup();
    const theme = await screen.findByRole('radiogroup', { name: 'Theme' });
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    await user.click(within(theme).getByRole('radio', { name: 'Dark' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });
    await user.click(within(theme).getByRole('radio', { name: 'System' }));
    await waitFor(() => {
      expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    });
  });

  it('marks the open section in its nav and moves between sections', async () => {
    const router = await open('/settings', sidecar(DETECTED.ready));
    const user = userEvent.setup();
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(
      within(nav)
        .getByRole('link', { name: /^Agent/ })
        .getAttribute('aria-current'),
    ).toBe('page');
    await user.click(within(nav).getByRole('link', { name: /^Appearance/ }));
    await screen.findByRole('heading', { level: 2, name: 'Appearance' });
    expect(router.state.location.search).toEqual({ section: 'appearance' });
    expect(
      within(nav)
        .getByRole('link', { name: /^Agent/ })
        .hasAttribute('aria-current'),
    ).toBe(false);
  });

  it('first boot without a CLI links to the path setting', async () => {
    const router = await open('/home', sidecar(DETECTED.missing));
    expect(router.state.location.pathname).toBe('/first-boot');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Set its path in Settings' }));
    expect(await screen.findByRole('button', { name: 'Choose the CLI' })).toBeDefined();
    expect(router.state.location.pathname).toBe('/settings');
    expect(router.state.location.search).toEqual({ section: 'agent' });
  });
});
