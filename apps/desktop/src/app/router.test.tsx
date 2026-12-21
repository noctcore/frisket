// @vitest-environment happy-dom
import { DEFAULT_SETTINGS, type ProviderDetection, type Settings } from '@frisket/contracts';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '../components/index.ts';
import { SidecarClient } from '../lib/sidecar-client.ts';
import type { SidecarTransport } from '../lib/transport.ts';
import { readLastRoute } from './last-route.ts';
import { ANNOUNCE_DELAY_MS } from './AppRoot.hooks.ts';
import { createAppRouter } from './router.tsx';
import { BOOT_TIMEOUT_MS } from './screens/BootScreen.hooks.ts';

const CLAUDE: ProviderDetection = {
  providerId: 'claude',
  displayName: 'Claude Code',
  installed: true,
  executablePath: '/usr/local/bin/claude',
  version: '2.1.4',
  auth: 'logged-in',
  problems: [],
};

/** Settings as saved after onboarding. */
const ONBOARDED: Settings = {
  ...DEFAULT_SETTINGS,
  projectsFolder: '/Users/me/Frisket',
  onboarded: true,
};

/** `settings` null makes `settings.get` fail, as when the sidecar cannot read the file. */
function clientWith(
  providers: readonly ProviderDetection[],
  settings: Settings | null = DEFAULT_SETTINGS,
): SidecarClient {
  const transport: SidecarTransport = {
    name: 'test',
    request: (method) => {
      if (method === 'providers.detect') return Promise.resolve({ providers });
      if (method === 'toolchain.detect') return Promise.resolve({ tools: [] });
      if (method === 'settings.get' && settings !== null)
        return Promise.resolve({ settings, recovery: null });
      return Promise.reject(new Error(`unexpected ${method}`));
    },
  };
  return new SidecarClient(transport);
}

function mount(client: SidecarClient, path: string) {
  const router = createAppRouter(client, createMemoryHistory({ initialEntries: [path] }));
  render(
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>,
  );
  return router;
}

/**
 * Opens `path` the way a reload does: through the boot check, which returns to `path` when the
 * CLI is ready and setup has run (the default here), and waits until the check has moved on.
 */
async function open(
  path: string,
  providers: readonly ProviderDetection[] = [CLAUDE],
  settings: Settings | null = ONBOARDED,
) {
  const router = mount(clientWith(providers, settings), path);
  await act(() => router.load());
  await waitFor(() => {
    expect(router.state.location.pathname).not.toBe('/');
    expect(router.state.status).toBe('idle');
  });
  return router;
}

/** A transport whose answers the test releases by hand, one method at a time. */
function heldTransport() {
  const held = new Map<string, (value: unknown) => void>();
  const transport: SidecarTransport = {
    name: 'held',
    request: (method) =>
      new Promise((resolve) => {
        held.set(method, resolve);
      }),
  };
  const release = async (method: string, value: unknown) => {
    await waitFor(() => {
      expect(held.has(method)).toBe(true);
    });
    await act(async () => {
      held.get(method)?.(value);
      await Promise.resolve();
    });
  };
  return { client: new SidecarClient(transport), release };
}

afterEach(() => {
  window.localStorage.clear();
});

describe('routes', () => {
  it.each([
    ['/first-boot', 'Setting up your table'],
    ['/onboarding', 'Check this computer'],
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
    const router = await open('/', [CLAUDE], DEFAULT_SETTINGS);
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

  it.each(['/nope', '/projects/a/b/c'])(
    '%s shows the not-found screen with one h1 and a way home',
    async (path) => {
      const user = userEvent.setup();
      const router = await open(path);
      const heading = await screen.findByRole('heading', { level: 1, name: 'Nothing here' });
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('main').contains(heading)).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Go home' }));
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/home');
      });
    },
  );

  it('a reload on a shell screen goes through the boot check first', async () => {
    const router = await open('/home', [{ ...CLAUDE, auth: 'logged-out' }]);
    expect(router.state.location.pathname).toBe('/first-boot');
  });

  it('a crafted next that leaves the app is ignored', async () => {
    const router = await open('/?next=//example.com/x');
    expect(router.state.location.pathname).toBe('/home');
  });

  it('boot waits for detection when settings answer first, with no flash', async () => {
    const { client, release } = heldTransport();
    const router = mount(client, '/');
    await act(() => router.load());
    await release('settings.get', { settings: ONBOARDED, recovery: null });
    expect(router.state.location.pathname).toBe('/');
    await release('providers.detect', { providers: [CLAUDE] });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/home');
    });
  });

  it('boot waits for settings when detection answers first, with no flash', async () => {
    const { client, release } = heldTransport();
    const router = mount(client, '/');
    await act(() => router.load());
    await release('providers.detect', { providers: [CLAUDE] });
    expect(router.state.location.pathname).toBe('/');
    await release('settings.get', { settings: ONBOARDED, recovery: null });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/home');
    });
  });

  it('a sidecar that never answers shows Retry, and a late answer still moves on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { client, release } = heldTransport();
      const router = mount(client, '/');
      await act(() => router.load());
      await act(() => vi.advanceTimersByTimeAsync(BOOT_TIMEOUT_MS));
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
        'Frisket is not answering',
      );
      expect(screen.getByRole('alert').textContent).toMatch(/has not replied/);
      await act(async () => {
        screen.getByRole('button', { name: 'Try again' }).click();
        await Promise.resolve();
      });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Opening Frisket');
      await release('providers.detect', { providers: [CLAUDE] });
      await release('settings.get', { settings: ONBOARDED, recovery: null });
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/home');
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('first boot checks the provider the settings name, not the fallback', async () => {
    const other: ProviderDetection = { ...CLAUDE, providerId: 'other', displayName: 'Other' };
    await open('/first-boot', [{ ...CLAUDE, installed: false }, other], {
      ...ONBOARDED,
      defaultProviderId: 'other',
    });
    expect(await screen.findByRole('button', { name: /Continue to setup/ })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('an unknown stage falls back to the first stage', async () => {
    const router = await open('/projects/ledgerly/launch');
    expect(router.state.location.pathname).toBe('/projects/ledgerly/references');
  });
});

describe('the project shell', () => {
  /** Opens a project route with a project list the test controls, or one it releases by hand. */
  async function openWithProjects(path: string, list: Promise<{ projects: unknown[] }>) {
    const base = clientWith([CLAUDE], ONBOARDED);
    const transport: SidecarTransport = {
      name: 'test',
      request: (method, params) =>
        method === 'projects.list' ? list : base.request(method as 'settings.get', params as never),
    };
    const router = mount(new SidecarClient(transport), path);
    await act(() => router.load());
    return router;
  }

  const topBar = () => screen.getByText('Frisket').closest('header');
  const crumb = () => topBar()?.querySelector('[title]');

  it('shows the name of a project whose id is a UUID, never the id', async () => {
    const id = 'c3d7d78f-0e6b-4f3a-9a52-0b6d2f1e8a10';
    const entry = {
      status: 'available',
      id,
      name: 'Ledgerly',
      rootPath: '/Users/me/Frisket/ledgerly',
      stage: 'design',
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
      lastOpenedAt: '2026-12-04T00:00:00.000Z',
    };
    await openWithProjects(`/projects/${id}/design`, Promise.resolve({ projects: [entry] }));
    await waitFor(() => {
      expect(crumb()?.textContent).toBe('Ledgerly');
    });
    expect(topBar()?.textContent).not.toContain(id);
  });

  it('says Project while the list loads, and keeps that when the project is not listed', async () => {
    let release: (value: { projects: unknown[] }) => void = () => undefined;
    const list = new Promise<{ projects: unknown[] }>((resolve) => {
      release = resolve;
    });
    await openWithProjects('/projects/c3d7d78f-0e6b/design', list);
    await waitFor(() => {
      expect(crumb()?.textContent).toBe('Project');
    });
    await act(async () => {
      release({ projects: [] });
      await list;
    });
    expect(crumb()?.textContent).toBe('Project');
  });

  it('never shows the name of the project left behind when its list answers late', async () => {
    const entry = (id: string, name: string) => ({
      status: 'available',
      id,
      name,
      rootPath: `/Users/me/Frisket/${id}`,
      stage: 'design',
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
      lastOpenedAt: '2026-12-04T00:00:00.000Z',
    });
    const both = { projects: [entry('pa', 'Alpha'), entry('pb', 'Beta')] };
    const releases: ((value: typeof both) => void)[] = [];
    const base = clientWith([CLAUDE], ONBOARDED);
    const transport: SidecarTransport = {
      name: 'test',
      request: (method, params) =>
        method === 'projects.list'
          ? new Promise((resolve) => {
              releases.push(resolve);
            })
          : base.request(method as 'settings.get', params as never),
    };
    const router = mount(new SidecarClient(transport), '/projects/pa/design');
    await act(() => router.load());
    await waitFor(() => {
      expect(releases).toHaveLength(1);
    });
    await act(() =>
      router.navigate({
        to: '/projects/$projectId/$stage',
        params: { projectId: 'pb', stage: 'design' },
      }),
    );
    await waitFor(() => {
      expect(releases).toHaveLength(2);
    });
    await act(async () => {
      releases[1]?.(both);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(crumb()?.textContent).toBe('Beta');
    });
    await act(async () => {
      releases[0]?.(both);
      await Promise.resolve();
    });
    expect(crumb()?.textContent).toBe('Beta');
  });

  it('truncates a long name and keeps the full name in the title', async () => {
    const name = 'A very long project name that keeps going '.repeat(4).trim();
    const entry = {
      status: 'available',
      id: 'p1',
      name,
      rootPath: '/Users/me/Frisket/p1',
      stage: 'design',
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
      lastOpenedAt: '2026-12-04T00:00:00.000Z',
    };
    await openWithProjects('/projects/p1/design', Promise.resolve({ projects: [entry] }));
    await waitFor(() => {
      expect(crumb()?.getAttribute('title')).toBe(name);
    });
    expect(crumb()?.className).toContain('truncate');
  });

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

describe('moving between screens', () => {
  const announcer = () => screen.getByTestId('route-announcer');
  /** Waits past the announce delay, so an announcement scheduled by the last step would show. */
  const pastAnnounceDelay = () =>
    act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, ANNOUNCE_DELAY_MS + 50);
        }),
    );

  it('moves focus to the new screen heading and announces it, from the rail', async () => {
    const user = userEvent.setup();
    await open('/home');
    const rail = screen.getByRole('navigation', { name: 'App' });
    within(rail).getByRole('button', { name: 'Settings' }).focus();
    await user.keyboard('{Enter}');
    const heading = await screen.findByRole('heading', { level: 1, name: 'Settings' });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    await waitFor(() => {
      expect(announcer().textContent).toBe('Settings');
    });
    expect(announcer().getAttribute('aria-live')).toBe('polite');
    await user.click(within(rail).getByRole('button', { name: 'Home' }));
    await waitFor(() => {
      expect(announcer().textContent).toBe('Home');
    });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Home' }));
  });

  it('a reload that boot hands back to its screen neither moves focus nor announces', async () => {
    await open('/settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(document.activeElement).toBe(document.body);
    await pastAnnounceDelay();
    expect(announcer().textContent).toBe('');
  });

  it('first boot Continue moves focus to the landing screen heading and announces it', async () => {
    const user = userEvent.setup();
    let provider: ProviderDetection = { ...CLAUDE, auth: 'logged-out' };
    const transport: SidecarTransport = {
      name: 'test',
      request: (method) => {
        if (method === 'providers.detect') return Promise.resolve({ providers: [provider] });
        if (method === 'settings.get')
          return Promise.resolve({ settings: ONBOARDED, recovery: null });
        return Promise.reject(new Error(`unexpected ${method}`));
      },
    };
    const router = mount(new SidecarClient(transport), '/');
    await act(() => router.load());
    await screen.findByRole('heading', { level: 1, name: 'Setting up your table' });
    await pastAnnounceDelay();
    expect(announcer().textContent).toBe('');
    provider = CLAUDE;
    await user.click(await screen.findByRole('button', { name: /check again/i }));
    await user.click(await screen.findByRole('button', { name: 'Continue to setup' }));
    const heading = await screen.findByRole('heading', { level: 1, name: 'Home' });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    await waitFor(() => {
      expect(announcer().textContent).toBe('Home');
    });
  });

  it('announces again when two screens in a row share a title', async () => {
    const router = await open('/projects/ledgerly/design?panel=checks');
    const go = (projectId: string) =>
      act(() =>
        router.navigate({
          to: '/projects/$projectId/$stage',
          params: { projectId, stage: 'design' },
          search: { panel: 'checks' },
        }),
      );
    await go('other');
    await waitFor(() => {
      expect(announcer().textContent).toBe('Design');
    });
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      seen.push(announcer().textContent);
    });
    observer.observe(announcer(), { childList: true, characterData: true, subtree: true });
    await go('third');
    await waitFor(() => {
      expect(seen).toEqual(['', 'Design']);
    });
    observer.disconnect();
  });

  it('a new panel on the same screen keeps focus on the rail', async () => {
    const user = userEvent.setup();
    const router = await open('/projects/ledgerly/design?panel=checks');
    const tokens = screen.getByRole('button', { name: 'Tokens' });
    tokens.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(router.state.location.search).toEqual({ panel: 'tokens' });
    });
    expect(document.activeElement).toBe(tokens);
    await pastAnnounceDelay();
    expect(announcer().textContent).toBe('');
  });
});
