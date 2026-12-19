// @vitest-environment happy-dom
import { DEFAULT_SETTINGS, type MethodName, type TranscriptLine } from '@frisket/contracts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { RECORDINGS } from '../../lib/fixtures/session-recordings.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { AgentPanel } from './AgentPanel.tsx';

const CWD = '/Users/ada/ledgerly';
const AT = '2026-12-19T10:00:00.000Z';

const STORED: TranscriptLine[] = [
  { kind: 'prompt', at: AT, sessionId: 'earlier', turnId: 1, text: 'Tighten the footer spacing' },
  ...RECORDINGS.completed
    .filter((event) => event.turnId === 1)
    .map((event): TranscriptLine => ({
      kind: 'event',
      at: AT,
      event: { ...event, sessionId: 'earlier' },
    })),
];

function setup(lines: TranscriptLine[] = STORED, failRead = false) {
  const calls: [MethodName, unknown][] = [];
  const answers: Partial<Record<MethodName, () => unknown>> = {
    'providers.models': () => ({ models: [] }),
    'settings.get': () => ({ settings: DEFAULT_SETTINGS, recovery: null }),
    'transcripts.read': () => {
      if (failRead) throw new Error('no transcript');
      return { lines, skippedLines: 0 };
    },
    'session.start': () => ({ sessionId: 'live-1', resumed: true }),
    'session.send': () => ({ turnId: 1 }),
    'session.close': () => ({}),
  };
  const transport: SidecarTransport = {
    name: 'test',
    request: (method, params) => {
      calls.push([method, params]);
      try {
        return Promise.resolve(answers[method]?.());
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    subscribe: () => () => undefined,
  };
  const client = new SidecarClient(transport);
  render(<AgentPanel client={client} cwd={CWD} projectId="p1" />);
  const sent = (method: MethodName) => calls.filter(([name]) => name === method);
  return { sent, user: userEvent.setup() };
}

const conversation = () => screen.getByRole('region', { name: 'Conversation' });

describe('AgentPanel with a stored conversation', () => {
  it('shows the stored turns when the project opens', async () => {
    const { sent } = setup();
    await waitFor(() => {
      expect(within(conversation()).getByText('Tighten the footer spacing')).toBeTruthy();
    });
    expect(sent('transcripts.read')).toEqual([['transcripts.read', { projectId: 'p1' }]]);
  });

  it('starts an empty panel when the transcript cannot be read', async () => {
    const { sent } = setup(STORED, true);
    await waitFor(() => {
      expect(sent('transcripts.read')).toHaveLength(1);
    });
    expect(screen.getByText('Ask for a change to this site.')).toBeTruthy();
  });

  it('names the project when it starts a session, to continue the saved one', async () => {
    const { sent, user } = setup();
    await screen.findByText('Tighten the footer spacing');
    await user.type(screen.getByRole('textbox', { name: 'Message the agent' }), 'Next{Enter}');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(1);
    });
    expect(sent('session.start')[0]?.[1]).toMatchObject({ cwd: CWD, projectId: 'p1' });
    expect(sent('session.start')[0]?.[1]).not.toHaveProperty('fresh');
    // The stored turns stay above the new one.
    expect(within(conversation()).getByText('Tighten the footer spacing')).toBeTruthy();
  });

  it('hides the stored turns on New chat and starts the next session fresh', async () => {
    const { sent, user } = setup();
    await screen.findByText('Tighten the footer spacing');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.queryByText('Tighten the footer spacing')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Message the agent' }), 'Fresh{Enter}');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(1);
    });
    expect(sent('session.start')[0]?.[1]).toMatchObject({ projectId: 'p1', fresh: true });
  });
});
