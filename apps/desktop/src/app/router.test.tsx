// @vitest-environment happy-dom
import { DEFAULT_SETTINGS, type ProviderDetection, type Settings } from '@frisket/contracts';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { SidecarClient } from '../lib/sidecar-client.ts';
import type { SidecarTransport } from '../lib/transport.ts';
import { readLastRoute } from './last-route.ts';
import { createAppRouter } from './router.tsx';

const CLAUDE: ProviderDetection = {
  providerId: 'claude',
  displayName: 'Claude Code',
  installed: true,
  executablePath: '/usr/local/bin/claude',
  version: '2.1.4',
  auth: 'logged-in',
  problems: [],
};

/** Settings as saved after onboarding: a projects folder is set. */
const ONBOARDED: Settings = { ...DEFAULT_SETTINGS, projectsFolder: '/Users/me/Frisket' };

/** `settings` null makes `settings.get` fail, as when the sidecar cannot read the file. */
function clientWith(
  providers: readonly ProviderDetection[],
  settings: Settings | null = DEFAULT_SETTINGS,
): SidecarClient {
  const transport: SidecarTransport = {
    name: 'test',
    request: (method) => {
      if (method === 'providers.detect') return Promise.resolve({ providers });
      if (method === 'settings.get' && settings !== null)
        return Promise.resolve({ settings, recovery: null });
      return Promise.reject(new Error(`unexpected ${method}`));
    },
  };
  return new SidecarClient(transport);
}

async function open(
  path: string,
  providers: readonly ProviderDetection[] = [CLAUDE],
  settings: Settings | null = DEFAULT_SETTINGS,
) {
  const router = createAppRouter(
    clientWith(providers, settings),
    createMemoryHistory({ initialEntries: [path] }),
  );
  render(<RouterProvider router={router} />);
  await act(() => router.load());
  return router;
}

afterEach(() => {
  window.localStorage.clear();
});

describe('routes', () => {
  it.each([
    ['/first-boot', 'Agent setup'],
    ['/onboarding', 'Make Frisket yours'],
    ['/home', 'Home'],
    ['/settings', 'Settings'],
    ['/projects/ledgerly/direction', 'Direction'],
  ])('%s renders one h1 (%s) inside one main', async (path, title) => {
    await open(path);
    const heading = await screen.findByRole('heading', { level: 1, name: title });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getByRole('main').contains(heading)).toBe(true);
  });

  it('the start route sends a usable CLI with no settings to onboarding', async () => {
    const router = await open('/');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/onboarding');
    });
  });

  it('the start route sends a usable CLI with saved settings home', async () => {
    const router = await open('/', [CLAUDE], ONBOARDED);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/home');
    });
  });

  it('the start route treats settings that fail to load as none', async () => {
    const router = await open('/', [CLAUDE], null);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/onboarding');
    });
  });

  it('the start route sends a signed-out CLI to first boot', async () => {
    const router = await open('/', [{ ...CLAUDE, auth: 'logged-out' }]);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/first-boot');
    });
  });

  it('an unknown stage falls back to the first stage', async () => {
    const router = await open('/projects/ledgerly/launch');
    expect(router.state.location.pathname).toBe('/projects/ledgerly/references');
  });
});

describe('the project shell', () => {
  it('marks the current stage tab and rail item with aria-current and moves by keyboard', async () => {
    const user = userEvent.setup();
    const router = await open('/projects/ledgerly/design?panel=checks');
    const stages = screen.getByRole('navigation', { name: 'Stages' });
    const design = screen.getByRole('link', { name: 'Design' });
    expect(stages.contains(design)).toBe(true);
    expect(design.getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Export' }).hasAttribute('aria-current')).toBe(false);
    expect(screen.getByRole('button', { name: 'Checks' }).getAttribute('aria-current')).toBe(
      'true',
    );

    // Rail: the stage's own panels come after the fixed core.
    const rail = screen.getByRole('navigation', { name: 'Panels' });
    const names = [...rail.querySelectorAll('button')].map((button) => button.textContent);
    expect(names).toEqual(['Pages', 'Layers', 'Tokens', 'Blocks', 'Checks', 'Home']);

    screen.getByRole('button', { name: 'Tokens' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Tokens' }).getAttribute('aria-current')).toBe(
        'true',
      );
    });
    expect(router.state.location.search).toEqual({ panel: 'tokens' });

    screen.getByRole('link', { name: 'Export' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/ledgerly/export');
    });
    expect(screen.getByRole('link', { name: 'Export' }).getAttribute('aria-current')).toBe('page');
    // A core panel survives the stage change.
    expect(router.state.location.search).toEqual({ panel: 'tokens' });
  });

  it('remembers the last stage and panel per project and reopens there', async () => {
    await open('/projects/ledgerly/blocks?panel=library');
    await waitFor(() => {
      expect(readLastRoute('ledgerly')).toEqual({ stage: 'blocks', panel: 'library' });
    });
    document.body.innerHTML = '';
    const router = await open('/projects/ledgerly');
    expect(router.state.location.pathname).toBe('/projects/ledgerly/blocks');
    expect(router.state.location.search).toEqual({ panel: 'library' });
    expect(readLastRoute('fieldwork')).toBeNull();
  });

  it('the skip link moves focus to the main content without changing the route', async () => {
    const user = userEvent.setup();
    const router = await open('/home');
    await user.tab();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(document.activeElement).toBe(skip);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('main'));
    expect(router.state.location.pathname).toBe('/home');
  });
});
