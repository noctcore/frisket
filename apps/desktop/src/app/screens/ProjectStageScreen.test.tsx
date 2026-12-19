// @vitest-environment happy-dom
import { DEFAULT_SETTINGS, type MethodName } from '@frisket/contracts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SidecarClient } from '../../lib/sidecar-client.ts';
import { SidecarRequestError, type SidecarTransport } from '../../lib/transport.ts';
import { ProjectStageScreen } from './ProjectStageScreen.tsx';

const route = vi.hoisted((): { client: SidecarClient | null } => ({ client: null }));

vi.mock('@tanstack/react-router', () => ({
  useRouteContext: () => ({ client: route.client }),
  useNavigate: () => () => Promise.resolve(),
}));

const NOW = '2026-12-04T00:00:00.000Z';
const ROOT = '/Users/ada/Frisket/ledgerly';

const opened = {
  project: {
    status: 'available',
    id: 'ledgerly',
    name: 'Ledgerly',
    rootPath: ROOT,
    stage: 'design',
    createdAt: NOW,
    updatedAt: NOW,
    lastOpenedAt: NOW,
  },
  manifest: {
    version: 1,
    id: 'ledgerly',
    name: 'Ledgerly',
    createdAt: NOW,
    updatedAt: NOW,
    stage: 'design',
    providerId: 'claude',
    sessionId: null,
    templateId: 'vite-react',
    devices: [{ id: 'desktop', label: 'Desktop', width: 1280, height: 800 }],
  },
};

/** A sidecar that opens the project (or refuses to) and starts the agent's sessions. */
function mount(open: () => unknown) {
  const calls: [MethodName, unknown][] = [];
  const answers: Partial<Record<MethodName, () => unknown>> = {
    'projects.open': open,
    'providers.models': () => ({ models: [] }),
    'settings.get': () => ({ settings: DEFAULT_SETTINGS, recovery: null }),
    'session.start': () => ({ sessionId: 'stage-session' }),
    'session.send': () => ({ turnId: 1 }),
    'proposals.list': () => ({ proposals: [] }),
  };
  const transport: SidecarTransport = {
    name: 'test',
    request: (method, params) => {
      calls.push([method, params]);
      const answer = answers[method];
      if (answer === undefined) return Promise.reject(new Error(`unexpected ${method}`));
      try {
        return Promise.resolve(answer());
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    subscribe: () => () => undefined,
  };
  route.client = new SidecarClient(transport);
  render(<ProjectStageScreen projectId="ledgerly" stage="design" panel="pages" />);
  return { calls };
}

describe('ProjectStageScreen', () => {
  it('runs the agent in the opened project root', async () => {
    const { calls } = mount(() => opened);
    expect(await screen.findByText('ledgerly')).toBeTruthy();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Message the agent' }), 'Hello{Enter}');
    await waitFor(() => {
      expect(calls.some(([method]) => method === 'session.start')).toBe(true);
    });
    const start = calls.find(([method]) => method === 'session.start');
    expect(start?.[1]).toMatchObject({ cwd: ROOT });
    expect(calls.find(([method]) => method === 'projects.open')?.[1]).toEqual({
      projectId: 'ledgerly',
    });
  });

  it('tells the agent panel why the project folder could not be opened', async () => {
    mount(() => {
      throw new SidecarRequestError('folder-missing', 'The project folder is gone.');
    });
    await screen.findByText('The project folder could not be opened: The project folder is gone.');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  });
});
