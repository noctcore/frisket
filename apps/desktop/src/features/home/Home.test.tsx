// @vitest-environment happy-dom
import type { ProjectEntry } from '@frisket/contracts';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { createAppRouter } from '../../app/router.tsx';
import { ToastProvider } from '../../components/index.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { SidecarRequestError } from '../../lib/transport.ts';
import { peekFirstMessage } from '../agent/first-message.ts';

const NOW = new Date().toISOString();
const CLAUDE = {
  providerId: 'claude',
  displayName: 'Claude Code',
  installed: true,
  executablePath: '/usr/local/bin/claude',
  version: '2.1.4',
  auth: 'logged-in',
  problems: [],
};

const summary = (id: string, name: string, stage = 'blocks') => ({
  status: 'available' as const,
  id,
  name,
  rootPath: `/Users/me/Frisket/${id}`,
  stage,
  createdAt: NOW,
  updatedAt: NOW,
  lastOpenedAt: NOW,
});

async function setup(options: { projects: readonly unknown[]; createFails?: boolean }) {
  const calls: { method: string; params: unknown }[] = [];
  const transport: SidecarTransport = {
    name: 'test',
    request: (method, params) => {
      calls.push({ method, params });
      switch (method) {
        case 'providers.detect':
          return Promise.resolve({ providers: [CLAUDE] });
        case 'settings.get':
          return Promise.resolve({
            settings: { ...defaults(), projectsFolder: '/Users/me/Frisket' },
            recovery: null,
          });
        case 'projects.list':
          return Promise.resolve({ projects: options.projects as ProjectEntry[] });
        case 'projects.create': {
          if (options.createFails === true) {
            return Promise.reject(new SidecarRequestError('not-empty', 'The folder is not empty.'));
          }
          const { name } = params as { name: string };
          return Promise.resolve({
            project: summary('new-1', name, 'references'),
            manifest: {
              version: 1,
              id: 'new-1',
              name,
              createdAt: NOW,
              updatedAt: NOW,
              stage: 'references',
              providerId: 'claude',
              sessionId: null,
              templateId: 'landing',
              devices: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
            },
          });
        }
        case 'projects.open':
          return Promise.reject(new Error('stop here'));
        default:
          return Promise.reject(new Error(`unexpected ${method}`));
      }
    },
  };
  const router = createAppRouter(
    new SidecarClient(transport),
    createMemoryHistory({ initialEntries: ['/home'] }),
  );
  render(
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>,
  );
  await act(() => router.load());
  await waitFor(() => {
    expect(router.state.location.pathname).toBe('/home');
  });
  return { router, calls };
}

// DEFAULT_SETTINGS comes from contracts; imported lazily to keep the fixture list short.
import { DEFAULT_SETTINGS } from '@frisket/contracts';
const defaults = () => DEFAULT_SETTINGS;

afterEach(() => {
  window.localStorage.clear();
});

describe('Home', () => {
  it('shows the empty line and the sample button when there are no projects', async () => {
    await setup({ projects: [] });
    expect(await screen.findByText(/Your table is empty/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open the sample project' })).toBeTruthy();
  });

  it('creates the sample project once, then opens it at the design stage', async () => {
    const user = userEvent.setup();
    const { router, calls } = await setup({ projects: [] });
    await user.click(await screen.findByRole('button', { name: 'Open the sample project' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/new-1/design');
    });
    expect(calls.find((c) => c.method === 'projects.create')?.params).toEqual({
      name: 'Sample project',
      templateId: 'landing',
    });
  });

  it('submitting a prompt creates a project through projects.create, keeps the first message and navigates', async () => {
    const user = userEvent.setup();
    const { router, calls } = await setup({ projects: [] });
    const box = await screen.findByRole('textbox', { name: 'What do you want to make?' });
    const start = screen.getByRole('button', { name: 'Start the project' });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    await user.type(box, 'a bakery site');
    await user.click(screen.getByRole('button', { name: 'Landing page' }));
    await user.click(start);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/new-1/references');
    });
    expect(calls.find((c) => c.method === 'projects.create')?.params).toEqual({
      name: 'A bakery site',
      templateId: 'landing',
    });
    expect(peekFirstMessage('new-1')).toBe('I want to make a landing page. a bakery site');
  });

  it('reports a failed start and keeps the prompt', async () => {
    const user = userEvent.setup();
    await setup({ projects: [], createFails: true });
    const box = await screen.findByRole('textbox', { name: 'What do you want to make?' });
    await user.type(box, 'a bakery site');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    expect((await screen.findByRole('alert')).textContent).toContain('The folder is not empty.');
    expect((box as HTMLTextAreaElement).value).toBe('a bakery site');
  });

  it('lists recent projects as links that name their stage, and unavailable ones apart', async () => {
    await setup({
      projects: [
        summary('a', 'Bakery', 'design'),
        {
          status: 'unavailable',
          id: 'b',
          name: 'Old site',
          rootPath: '/Users/me/Frisket/old',
          lastOpenedAt: '2026-01-01T00:00:00.000Z',
          reason: 'folder-missing',
          message: 'gone',
        },
      ],
    });
    const link = await screen.findByRole('link', { name: /Bakery/ });
    expect(link.textContent).toContain('Stage: Design');
    expect(link.getAttribute('href')).toContain('/projects/a');
    const list = within(screen.getByRole('main')).getByRole('list');
    expect(within(list).getByText(/unavailable/)).toBeTruthy();
    expect(screen.queryByText(/Your table is empty/)).toBeNull();
    expect(screen.queryByRole('link', { name: /Old site/ })).toBeNull();
  });
});
