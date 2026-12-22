// @vitest-environment happy-dom
import type { ProjectEntry } from '@frisket/contracts';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAppRouter } from '../../app/router.tsx';
import { ToastProvider } from '../../components/index.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { SidecarRequestError } from '../../lib/transport.ts';
import { peekFirstImages, peekFirstMessage, peekFirstModel } from '../agent/first-message.ts';
import { fileOf, PNG_1X1, pngBytes, SIGNATURES, SVG } from '../attachments/fixtures.ts';
import { openImage } from '../attachments/raster.ts';

vi.mock('../attachments/raster.ts', () => ({
  openImage: vi.fn(() =>
    Promise.resolve({
      render: () => Promise.resolve({ png: pngBytes(), thumbnail: 'data:image/png;base64,AAAA' }),
      close: () => undefined,
    }),
  ),
}));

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

const MODELS = [
  { id: 'sonnet', displayName: 'Sonnet', isDefault: true },
  { id: 'opus', displayName: 'Opus', isDefault: false },
];

async function setup(options: {
  projects: readonly unknown[];
  createFails?: boolean;
  /** The provider's models; omitted means the list request fails. */
  models?: readonly unknown[];
  defaultModel?: string | null;
}) {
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
            settings: {
              ...defaults(),
              onboarded: true,
              projectsFolder: '/Users/me/Frisket',
              defaultModel: options.defaultModel ?? null,
            },
            recovery: null,
          });
        case 'providers.models':
          return options.models === undefined
            ? Promise.reject(new Error('no models'))
            : Promise.resolve({ models: options.models });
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
    const creates = calls.filter((c) => c.method === 'projects.create');
    expect(creates).toHaveLength(1);
    expect(creates[0]?.params).toEqual({ name: 'Sample project', templateId: 'landing' });
  });

  it('submitting a prompt creates a project through projects.create, keeps the first message and navigates', async () => {
    const user = userEvent.setup();
    const { router, calls } = await setup({ projects: [] });
    const box = await screen.findByRole('textbox', { name: 'What do you want to make?' });
    const start = screen.getByRole('button', { name: 'Start the project' });
    await user.click(start);
    expect(screen.getByText('Describe what to make first.')).toBeTruthy();
    expect(document.activeElement).toBe(box);
    expect(calls.some((c) => c.method === 'projects.create')).toBe(false);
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

  it('takes a pasted, a dropped and a picked picture and keeps them with the first message', async () => {
    const user = userEvent.setup();
    const { router } = await setup({ projects: [] });
    const box = await screen.findByRole('textbox', { name: 'What do you want to make?' });
    fireEvent.paste(box, {
      clipboardData: {
        files: [fileOf(SIGNATURES.png, 'pasted.png', 'image/png')],
        getData: () => '',
      },
    });
    fireEvent.drop(screen.getByRole('form', { name: 'Start a project' }), {
      dataTransfer: {
        types: ['Files'],
        files: [fileOf(SIGNATURES.gif, 'dropped.gif', 'image/gif')],
      },
    });
    await user.upload(
      screen.getByTestId('attach-input'),
      fileOf(SIGNATURES.webp, 'picked.webp', 'image/webp'),
    );
    const row = await screen.findByRole('list', { name: 'Attached images' });
    await waitFor(() => {
      expect(within(row).getAllByRole('listitem')).toHaveLength(3);
    });
    await user.click(screen.getByRole('button', { name: 'Remove dropped.gif' }));
    await user.type(box, 'match these');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/new-1/references');
    });
    expect(peekFirstImages('new-1').map((item) => [item.name, item.image.data])).toEqual([
      ['pasted.png', PNG_1X1],
      ['picked.webp', PNG_1X1],
    ]);
  });

  it('keeps Start off while a picture is still being read', async () => {
    const user = userEvent.setup();
    await setup({ projects: [] });
    let finish: () => void = () => undefined;
    vi.mocked(openImage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({
              render: () =>
                Promise.resolve({ png: pngBytes(), thumbnail: 'data:image/png;base64,AAAA' }),
              close: () => undefined,
            });
          };
        }),
    );
    await user.type(
      await screen.findByRole('textbox', { name: 'What do you want to make?' }),
      'a bakery',
    );
    await user.upload(
      screen.getByTestId('attach-input'),
      fileOf(SIGNATURES.png, 'slow.png', 'image/png'),
    );
    const start = screen.getByRole<HTMLButtonElement>('button', { name: 'Start the project' });
    await waitFor(() => {
      expect(start.disabled).toBe(true);
    });
    finish();
    await screen.findByRole('button', { name: 'Remove slow.png' });
    expect(start.disabled).toBe(false);
  });

  it('refuses an SVG and a fake PNG on Home with a message', async () => {
    await setup({ projects: [] });
    const box = await screen.findByRole('textbox', { name: 'What do you want to make?' });
    fireEvent.paste(box, {
      clipboardData: {
        files: [fileOf(SVG, 'logo.svg', 'image/svg+xml'), fileOf('text', 'fake.png', 'image/png')],
        getData: () => '',
      },
    });
    expect(await screen.findByText(/is not a PNG, JPEG, WebP or GIF image\./)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Attached images' })).toBeNull();
  });

  it('preselects the settings default model and starts the project on the one picked', async () => {
    const user = userEvent.setup();
    const { router } = await setup({ projects: [], models: MODELS, defaultModel: 'opus' });
    const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Made with' });
    await waitFor(() => {
      expect(picker.value).toBe('opus');
    });
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Sonnet', 'Opus']);
    await user.selectOptions(picker, 'sonnet');
    await user.type(screen.getByRole('textbox', { name: 'What do you want to make?' }), 'a bakery');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/new-1/references');
    });
    expect(peekFirstModel('new-1')).toBe('sonnet');
  });

  it("falls back to the provider's default model when settings name none", async () => {
    const user = userEvent.setup();
    await setup({ projects: [], models: MODELS });
    const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Made with' });
    await waitFor(() => {
      expect(picker.value).toBe('sonnet');
    });
    await user.type(screen.getByRole('textbox', { name: 'What do you want to make?' }), 'a bakery');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await waitFor(() => {
      expect(peekFirstModel('new-1')).toBe('sonnet');
    });
  });

  it('skips a settings default the provider no longer lists', async () => {
    const user = userEvent.setup();
    await setup({ projects: [], models: MODELS, defaultModel: 'retired' });
    const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Made with' });
    await waitFor(() => {
      expect(picker.value).toBe('sonnet');
    });
    await user.type(screen.getByRole('textbox', { name: 'What do you want to make?' }), 'a bakery');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await waitFor(() => {
      expect(peekFirstModel('new-1')).toBe('sonnet');
    });
  });

  it('still starts with no model chosen when the model list fails', async () => {
    const user = userEvent.setup();
    const { router } = await setup({ projects: [] });
    const picker = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Made with' });
    await waitFor(() => {
      expect(picker.disabled).toBe(false);
    });
    expect(picker.value).toBe('default');
    await user.type(screen.getByRole('textbox', { name: 'What do you want to make?' }), 'a bakery');
    await user.click(screen.getByRole('button', { name: 'Start the project' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/new-1/references');
    });
    expect(peekFirstMessage('new-1')).toBe('a bakery');
    expect(peekFirstModel('new-1')).toBeNull();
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

  it('starts with Ctrl+Enter, and a chip toggles off when chosen again', async () => {
    const user = userEvent.setup();
    const { router, calls } = await setup({ projects: [] });
    const box = await screen.findByRole('textbox', { name: 'What do you want to make?' });
    const chip = screen.getByRole('button', { name: 'Portfolio' });
    await user.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    await user.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    await user.type(box, 'my work');
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/projects/new-1/references');
    });
    expect(calls.filter((c) => c.method === 'projects.create')).toHaveLength(1);
    expect(peekFirstMessage('new-1')).toBe('my work');
  });

  it('reaches a recent project with the Tab key', async () => {
    const user = userEvent.setup();
    await setup({ projects: [summary('a', 'Bakery', 'design')] });
    const link = await screen.findByRole('link', { name: /Bakery/ });
    for (let presses = 0; presses < 14 && document.activeElement !== link; presses += 1) {
      await user.tab();
    }
    expect(document.activeElement).toBe(link);
  });
});
