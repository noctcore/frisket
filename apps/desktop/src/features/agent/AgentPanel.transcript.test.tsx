// @vitest-environment happy-dom
import {
  DEFAULT_SETTINGS,
  type MethodName,
  type Proposal,
  type TranscriptLine,
} from '@frisket/contracts';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { RECORDINGS } from '../../lib/fixtures/session-recordings.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarSignal, SidecarTransport } from '../../lib/transport.ts';
import { AgentPanel } from './AgentPanel.tsx';
import { useAgentChat } from './AgentPanel.hooks.ts';
import { CROP_NOT_RESENT, resendable } from './resend.ts';
import type { CommandRequest } from '../../lib/session-state.ts';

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

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SELECTION = {
  stamp: 'src/sections/Hero.tsx:42:7',
  file: 'app/src/sections/Hero.tsx',
  line: 42,
  column: 7,
  tag: 'a',
  component: 'HeroLink',
  text: 'Open an account',
  html: '<a>Open an account</a>',
  styles: [],
  crop: { image: 1, width: 1, height: 1, thumbnail: `data:image/png;base64,${PNG}` },
  cropNote: null,
  trimmed: ['html' as const],
};

/** A stored command about a selected element whose turn failed. */
const STORED_COMMAND: TranscriptLine[] = [
  {
    kind: 'prompt',
    at: AT,
    sessionId: 'earlier',
    turnId: 1,
    text: 'Make this bolder',
    selection: SELECTION,
  },
  ...RECORDINGS.errored.map((event): TranscriptLine => ({
    kind: 'event',
    at: AT,
    event: { ...event, sessionId: 'earlier', turnId: 1 },
  })),
];

function setup(
  lines: TranscriptLine[] = STORED,
  failRead = false,
  waiting: Proposal | null = null,
) {
  // Every subscriber hears each signal, as on the real transports (the proposals listen too).
  const listeners = new Set<(signal: SidecarSignal) => void>();
  const listener = (signal: SidecarSignal) => {
    for (const next of listeners) next(signal);
  };
  let sessions = 0;
  const calls: [MethodName, unknown][] = [];
  const answers: Partial<Record<MethodName, () => unknown>> = {
    'providers.models': () => ({ models: [] }),
    'settings.get': () => ({ settings: DEFAULT_SETTINGS, recovery: null }),
    'transcripts.read': () => {
      if (failRead) throw new Error('no transcript');
      return { lines, skippedLines: 0 };
    },
    'session.start': () => {
      sessions += 1;
      return { sessionId: `live-${String(sessions)}`, resumed: true };
    },
    'session.send': () => ({ turnId: 1 }),
    'session.close': () => ({}),
    'proposals.list': () => ({ proposals: waiting === null ? [] : [waiting] }),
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
    subscribe: (next) => {
      listeners.add(next);
      return () => listeners.delete(next);
    },
  };
  const client = new SidecarClient(transport);
  const onReviewProposal = vi.fn();
  const panel = (
    <AgentPanel client={client} cwd={CWD} projectId="p1" onReviewProposal={onReviewProposal} />
  );
  const view = render(panel);
  const sent = (method: MethodName) => calls.filter(([name]) => name === method);
  const status = (payload: unknown) => {
    act(() => {
      listener({ channel: 'status', payload });
    });
  };
  /** Leave the screen and come back: a fresh panel on the same sidecar client. */
  const leaveAndReturn = () => {
    view.unmount();
    render(panel);
  };
  const event = (payload: unknown) => {
    act(() => {
      listener({ channel: 'event', payload });
    });
  };
  SendCommand = ({ text, request }) => {
    const chat = useAgentChat(client, CWD, 'p1', false);
    return (
      <button
        type="button"
        onClick={() => {
          void chat.send(text, request);
        }}
      >
        Send the command
      </button>
    );
  };
  return { sent, status, event, leaveAndReturn, onReviewProposal, user: userEvent.setup() };
}

/** Sends a command the way the inspector's command field does, on the panel's sidecar client. */
let SendCommand: (props: { text: string; request: CommandRequest }) => React.JSX.Element = () => {
  throw new Error('setup first');
};

const conversation = () => screen.getByRole('region', { name: 'Conversation' });

describe('AgentPanel with a stored conversation', () => {
  it('shows a proposal note in an empty conversation', async () => {
    const { event, sent } = setup([]);
    await waitFor(() => {
      expect(sent('proposals.list')).toHaveLength(1);
    });
    event({
      type: 'proposals.changed',
      projectId: 'p1',
      prompt: 'Tighten the footer spacing',
      appliedCommit: '0123456789abcdef0123456789abcdef01234567',
    });
    expect(
      await within(conversation()).findByText('Applied directly as commit 0123456.'),
    ).toBeTruthy();
  });

  it('says a proposal waits, opens it for review and notes Apply directly after its turn', async () => {
    const waiting: Proposal = {
      id: 'proposal-0001',
      projectId: 'p1',
      status: 'pending',
      prompt: 'Tighten the footer spacing',
      createdAt: '2026-12-19T10:00:00.000Z',
      view: 'proposed',
      files: [{ path: 'app/src/Footer.tsx', change: 'modified' }],
      patch: '',
      patchTruncated: false,
      changesIgnoreRules: false,
      recovered: false,
    };
    const { event, onReviewProposal, user } = setup(STORED, false, waiting);
    const notice = await screen.findByText(/1 file waits for review\./);
    // The composer keeps the draft but cannot send, and says why.
    const field = screen.getByRole('textbox');
    expect(field.getAttribute('aria-describedby')).toContain(notice.id);

    await user.click(
      within(notice.parentElement ?? document.body).getByRole('button', { name: 'Review' }),
    );
    expect(onReviewProposal).toHaveBeenCalledTimes(1);
    event({
      type: 'proposals.changed',
      projectId: 'p1',
      prompt: 'Tighten the footer spacing',
      appliedCommit: '0123456789abcdef0123456789abcdef01234567',
    });
    const note = await within(conversation()).findByText('Applied directly as commit 0123456.');
    // Placed after the turn that made the change, not at the end of the chat.
    const turn = within(conversation()).getByText('Tighten the footer spacing');
    expect(turn.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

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

  it('does not show a session twice when the transcript holds one the store has live', async () => {
    const live: TranscriptLine[] = [
      {
        kind: 'prompt',
        at: AT,
        sessionId: 'live-1',
        turnId: 1,
        text: 'Stored copy of the live turn',
      },
      ...RECORDINGS.completed
        .filter((event) => event.turnId === 1)
        .map((event): TranscriptLine => ({
          kind: 'event',
          at: AT,
          event: { ...event, sessionId: 'live-1' },
        })),
    ];
    const { user } = setup([...STORED, ...live]);
    expect(await screen.findByText('Stored copy of the live turn')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Message the agent' }), 'Next{Enter}');
    await waitFor(() => {
      expect(screen.queryByText('Stored copy of the live turn')).toBeNull();
    });
    expect(within(conversation()).getByText('Tighten the footer spacing')).toBeTruthy();
    expect(within(conversation()).getByText('Next')).toBeTruthy();
  });

  it('says only that it started again when the restart resumes a saved conversation', async () => {
    const { user, status } = setup();
    await screen.findByText('Tighten the footer spacing');
    await user.type(screen.getByRole('textbox', { name: 'Message the agent' }), 'Next{Enter}');
    await screen.findByText('Next');
    status({ state: 'restarting', attempt: 1 });
    await user.click(await screen.findByRole('button', { name: 'Start again' }));
    expect(await screen.findByText('Started again')).toBeTruthy();
    expect(screen.queryByText('Started again, without the earlier messages')).toBeNull();
  });

  it('keeps New chat when the panel is left before the first prompt', async () => {
    const { sent, user, leaveAndReturn } = setup();
    await screen.findByText('Tighten the footer spacing');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    leaveAndReturn();
    // The stored turns stay hidden and the next session starts a new conversation.
    await waitFor(() => {
      expect(sent('transcripts.read')).toHaveLength(2);
    });
    expect(screen.queryByText('Tighten the footer spacing')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Message the agent' }), 'Fresh{Enter}');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(1);
    });
    expect(sent('session.start')[0]?.[1]).toMatchObject({ fresh: true });
  });

  it('shows a stored command with its element after a reload', async () => {
    setup(STORED_COMMAND);
    await screen.findByText('Make this bolder');
    const chip = within(conversation()).getByText('HeroLink').closest('div')?.parentElement;
    if (chip == null) throw new Error('no chip');
    const seen = [
      within(chip).queryByText('app/src/sections/Hero.tsx:42') !== null,
      within(chip).queryByText('Trimmed: HTML') !== null,
      chip.querySelector('img')?.getAttribute('src'),
    ];
    expect(seen).toEqual([true, true, SELECTION.crop.thumbnail]);
  });

  it('tries a failed command again with its element and crop', async () => {
    const { sent, user, event } = setup([]);
    const command = {
      selection: SELECTION,
      images: [{ mediaType: 'image/png' as const, data: PNG }],
    };
    render(<SendCommand text="Make this bolder" request={command} />);
    await user.click(screen.getByRole('button', { name: 'Send the command' }));
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    for (const recorded of RECORDINGS.errored) {
      event({ type: 'session.event', event: { ...recorded, sessionId: 'live-1', turnId: 1 } });
    }
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(2);
    });
    const expected = {
      sessionId: 'live-1',
      text: 'Make this bolder',
      selection: SELECTION,
      images: command.images,
    };
    expect(sent('session.send').map(([, params]) => params)).toEqual([expected, expected]);
  });

  it('sends a command again without a crop whose image is gone, and says so', () => {
    expect(resendable({ selection: SELECTION, images: [] })).toEqual({
      selection: { ...SELECTION, crop: null, cropNote: CROP_NOT_RESENT },
      images: [],
    });
    const whole = {
      selection: SELECTION,
      images: [{ mediaType: 'image/png' as const, data: PNG }],
    };
    expect(resendable(whole)).toBe(whole);
  });
});
