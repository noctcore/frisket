// @vitest-environment happy-dom
import type { DevServerStatus, MethodName } from '@frisket/contracts';
import { DEFAULT_PROOF_DEVICES } from '@frisket/core';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarSignal } from '../../lib/transport.ts';
import { Workspace } from './Workspace.tsx';

const status = (patch: Partial<DevServerStatus>): DevServerStatus => ({
  projectId: 'ledgerly',
  state: 'starting',
  url: null,
  port: null,
  restarts: 0,
  packageManager: 'pnpm',
  failure: null,
  ...patch,
});

const RUNNING = status({ state: 'running', url: 'http://127.0.0.1:5199/', port: 5199 });

function mount(initial: DevServerStatus = status({})) {
  const calls: [MethodName, unknown][] = [];
  const listeners = new Set<(signal: SidecarSignal) => void>();
  const client = new SidecarClient({
    name: 'test',
    request: (method, params) => {
      calls.push([method, params]);
      if (method === 'projects.readFile') {
        return Promise.resolve({ path: 'app/src/App.tsx', text: 'export function App() {\n}\n' });
      }
      return Promise.resolve({ status: initial });
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const emit = (event: unknown) => {
    act(() => {
      for (const listener of listeners) listener({ channel: 'event', payload: event });
    });
  };
  const view = render(
    <Workspace client={client} projectId="ledgerly" devices={DEFAULT_PROOF_DEVICES} />,
  );
  return { calls, emit, view, methods: () => calls.map(([method]) => method) };
}

const frames = () => document.querySelectorAll('iframe');

const realError = console.error.bind(console);

beforeEach(() => {
  window.localStorage.clear();
  // The test DOM does not load frame pages and reports each one; nothing else is muted.
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (!String(args[0]).includes('Iframe page loading is disabled')) realError(...args);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Workspace', () => {
  it('starts the dev server and shows one starting state until it runs', async () => {
    const { methods, emit } = mount();
    await waitFor(() => {
      expect(methods()).toContain('devserver.start');
    });
    expect(screen.getByRole('status').textContent).toContain('Starting the dev server');
    emit({ type: 'devserver.status', status: status({ state: 'installing' }) });
    expect(screen.getByRole('status').textContent).toContain('Installing the dependencies');
    expect(frames()).toHaveLength(0);
  });

  it('shows desktop, tablet and mobile frames of the loopback server, sandboxed', async () => {
    const { emit } = mount();
    emit({ type: 'devserver.status', status: RUNNING });
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const seen = [...frames()].map((frame) => [
      frame.getAttribute('src'),
      frame.getAttribute('width'),
      frame.getAttribute('sandbox'),
    ]);
    expect(seen).toEqual(
      ['1440', '820', '390'].map((width) => [
        'http://127.0.0.1:5199/',
        width,
        'allow-scripts allow-same-origin',
      ]),
    );
    expect(screen.getByText('127.0.0.1:5199').textContent).toBe('Dev server: 127.0.0.1:5199');
  });

  it('refuses a server address that is not the loopback dev server', async () => {
    const { emit } = mount();
    emit({
      type: 'devserver.status',
      status: { ...RUNNING, url: 'http://localhost:5199/' },
    });
    expect(await screen.findByRole('alert', { name: 'The preview was blocked' })).toBeTruthy();
    expect(frames()).toHaveLength(0);
  });

  it('shows one failure state with the log tail when the server crashes, and starts again', async () => {
    const { emit, calls } = mount();
    emit({ type: 'devserver.status', status: RUNNING });
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    emit({
      type: 'devserver.status',
      status: status({
        state: 'failed',
        failure: {
          code: 'crashed',
          message: 'The dev server kept crashing.',
          lastLines: ['vite v7', 'Error: Cannot find module ./Hero'],
        },
      }),
    });
    const alert = screen.getByRole('alert', { name: 'The preview stopped' });
    expect(alert.textContent).toContain('Error: Cannot find module ./Hero');
    expect(frames()).toHaveLength(0);
    calls.length = 0;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start again' }));
    await waitFor(() => {
      expect(calls.map(([method]) => method)).toEqual(['devserver.stop', 'devserver.start']);
    });
  });

  it('keeps focus on the moved frame and its move control', async () => {
    mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Move Mobile earlier' }));
    const afterFirst = document.activeElement?.getAttribute('aria-label');
    await user.click(screen.getByRole('button', { name: 'Move Mobile earlier' }));
    const afterSecond = document.activeElement?.getAttribute('aria-label');
    expect([afterFirst, afterSecond]).toEqual(['Move Mobile earlier', 'Move Mobile later']);
    expect([...frames()].map((frame) => frame.getAttribute('width'))).toEqual([
      '390',
      '1440',
      '820',
    ]);
  });

  it('keeps hidden frames and zoom across a restart of the app', async () => {
    const first = mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(3);
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Hide Tablet' }));
    await user.selectOptions(screen.getByLabelText('Desktop zoom'), '0.5');
    expect(frames()).toHaveLength(2);
    first.view.unmount();

    mount(RUNNING);
    await waitFor(() => {
      expect(frames()).toHaveLength(2);
    });
    expect([...frames()].map((frame) => frame.getAttribute('width'))).toEqual(['1440', '390']);
    expect(screen.getByLabelText<HTMLSelectElement>('Desktop zoom').value).toBe('0.5');
    expect(screen.getByRole('button', { name: 'Tablet' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('stops the dev server when the workspace closes', async () => {
    const { view, methods } = mount();
    view.unmount();
    await waitFor(() => {
      expect(methods()).toContain('devserver.stop');
    });
  });

  it('shows the entry component read only in the Code view', async () => {
    const { calls } = mount(RUNNING);
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Code' }));
    const code = await screen.findByRole('region', { name: 'Contents of app/src/App.tsx' });
    expect(code.textContent).toContain('export function App() {');
    expect(calls).toContainEqual([
      'projects.readFile',
      { projectId: 'ledgerly', path: 'app/src/App.tsx' },
    ]);
  });
});
