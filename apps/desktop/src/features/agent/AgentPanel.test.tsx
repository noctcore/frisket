// @vitest-environment happy-dom
import {
  DEFAULT_SETTINGS,
  TURN_TEXT_MAX_CHARS,
  type MethodName,
  type SessionEvent,
  type Settings,
} from '@frisket/contracts';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { RECORDED_SESSION, RECORDINGS } from '../../lib/fixtures/session-recordings.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarSignal, SidecarTransport } from '../../lib/transport.ts';
import { fileOf, PNG_1X1, SIGNATURES, SVG, pngBytes } from '../attachments/fixtures.ts';
import {
  peekFirstImages,
  peekFirstMessage,
  peekFirstModel,
  setFirstMessage,
} from './first-message.ts';
import { AgentPanel } from './AgentPanel.tsx';
import { AGENT_SYSTEM_PROMPT } from './next-prompts.ts';

vi.mock('../attachments/raster.ts', () => ({
  openImage: () =>
    Promise.resolve({
      render: () => Promise.resolve({ png: pngBytes(), thumbnail: 'data:image/png;base64,AAAA' }),
      close: () => undefined,
    }),
}));

const CWD = '/Users/ada/ledgerly';

const MODELS = [
  { id: 'sonnet', displayName: 'Sonnet', isDefault: true },
  { id: 'opus', displayName: 'Opus', isDefault: false },
];

/**
 * A sidecar for the panel: it answers the requests the panel makes and lets the test push the
 * session events the fake provider recorded (lib/fixtures/session-recordings.json).
 */
function setup(
  cwd: string | null = CWD,
  folderProblem: string | null = null,
  refuseSend: string | null = null,
  holdStart = false,
  failStarts: readonly number[] = [],
  projectId?: string,
  settings: Settings | 'loading' = DEFAULT_SETTINGS,
  switchModel = true,
) {
  let startCalls = 0;
  let releaseStart: () => void = () => undefined;
  let failStart: (message: string) => void = () => undefined;
  const startGate = holdStart
    ? new Promise<void>((resolve, reject) => {
        releaseStart = resolve;
        failStart = (message) => {
          reject(new Error(message));
        };
      })
    : null;
  const calls: [MethodName, unknown][] = [];
  let listener: (signal: SidecarSignal) => void = () => undefined;
  let sessions = 0;
  let turns = 0;
  let refuse = refuseSend;
  const answers: Partial<Record<MethodName, () => unknown>> = {
    'providers.models': () => ({ models: MODELS }),
    'providers.list': () => ({
      providers: [
        {
          providerId: 'claude',
          displayName: 'Claude',
          capabilities: {
            streaming: true,
            interrupt: true,
            resume: true,
            fileEdits: true,
            costReporting: true,
            images: true,
            permissions: true,
            switchModel,
          },
        },
      ],
    }),
    'settings.get': () =>
      settings === 'loading' ? new Promise(() => undefined) : { settings, recovery: null },
    'session.start': async () => {
      startCalls += 1;
      if (failStarts.includes(startCalls)) throw new Error('The agent could not start.');
      sessions += 1;
      const sessionId = sessions === 1 ? RECORDED_SESSION : `session-${String(sessions)}`;
      if (startGate !== null) await startGate;
      return { sessionId };
    },
    'session.send': () => {
      if (refuse !== null) throw new Error(refuse);
      turns += 1;
      return { turnId: turns };
    },
    'session.interrupt': () => ({}),
    'session.close': () => ({}),
    'session.permission-reply': () => ({}),
    'session.setPermissionMode': () => ({}),
    'session.setModel': () => ({}),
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
    subscribe: (next) => {
      listener = next;
      return () => undefined;
    },
  };
  const user = userEvent.setup();
  const client = new SidecarClient(transport);
  const panel = (folder: string | null) => (
    <AgentPanel
      client={client}
      cwd={folder}
      folderProblem={folderProblem}
      {...(projectId === undefined ? {} : { projectId })}
    />
  );
  const view = render(panel(cwd));
  /** The same panel moved to another project folder, as a route change without a remount. */
  const moveTo = (folder: string) => {
    view.rerender(panel(folder));
  };
  /** Leave the screen and come back: a fresh panel on the same sidecar client. */
  const leaveAndReturn = () => {
    view.unmount();
    render(panel(cwd));
  };
  const push = (events: readonly SessionEvent[]) => {
    act(() => {
      for (const event of events) {
        listener({ channel: 'event', payload: { type: 'session.event', event } });
      }
    });
  };
  const status = (payload: unknown) => {
    act(() => {
      listener({ channel: 'status', payload });
    });
  };
  /** Later prompts are accepted again, after a refused one. */
  const acceptSends = () => {
    refuse = null;
  };
  const sent = (method: MethodName) => calls.filter(([name]) => name === method);
  const field = () =>
    screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' });
  const conversation = () => screen.getByRole('region', { name: 'Conversation' });
  const ask = async (text: string) => {
    await user.type(field(), text);
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.send').length).toBeGreaterThan(0);
    });
  };
  return {
    acceptSends,
    user,
    push,
    status,
    sent,
    field,
    conversation,
    ask,
    moveTo,
    leaveAndReturn,
    answers,
    releaseStart: () => {
      releaseStart();
    },
    failStart: (message: string) => {
      failStart(message);
    },
  };
}

const turn = (list: readonly SessionEvent[], turnId: number) =>
  list.filter((event) => event.turnId === turnId);

const announcer = () => screen.getByTestId('agent-announcer');

describe('AgentPanel', () => {
  it('sends a prompt, starting the session in the project folder with the default model', async () => {
    const { ask, sent, field } = setup();
    await ask('Make the header calmer');
    expect(sent('session.start')).toEqual([
      [
        'session.start',
        {
          providerId: 'claude',
          cwd: CWD,
          systemPrompt: AGENT_SYSTEM_PROMPT,
          model: 'sonnet',
          permissionMode: 'ask-before-shell',
        },
      ],
    ]);
    expect(sent('session.send')).toEqual([
      ['session.send', { sessionId: RECORDED_SESSION, text: 'Make the header calmer' }],
    ]);
    expect(field().value).toBe('');
  });

  it('sends the first message waiting for the project once, as soon as the folder is open', async () => {
    setFirstMessage('ledgerly', 'I want to make a landing page. A bakery');
    const { sent } = setup(CWD, null, null, false, [], 'ledgerly');
    await waitFor(() => {
      expect(sent('session.send')).toEqual([
        [
          'session.send',
          { sessionId: RECORDED_SESSION, text: 'I want to make a landing page. A bakery' },
        ],
      ]);
    });
    expect(peekFirstMessage('ledgerly')).toBeNull();
  });

  it('starts on the provider default when the settings default is no longer offered', async () => {
    const { ask, sent } = setup(CWD, null, null, false, [], undefined, {
      ...DEFAULT_SETTINGS,
      defaultModel: 'retired',
    });
    await ask('Make the header calmer');
    expect(sent('session.start')).toEqual([
      [
        'session.start',
        {
          providerId: 'claude',
          cwd: CWD,
          systemPrompt: AGENT_SYSTEM_PROMPT,
          model: 'sonnet',
          permissionMode: 'ask-before-shell',
        },
      ],
    ]);
  });

  it('starts the first session on the model picked on Home, and the composer shows it', async () => {
    setFirstMessage('picked', 'A bakery site', 'opus');
    const { sent } = setup(CWD, null, null, false, [], 'picked');
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    expect(sent('session.start')).toEqual([
      [
        'session.start',
        {
          providerId: 'claude',
          cwd: CWD,
          systemPrompt: AGENT_SYSTEM_PROMPT,
          projectId: 'picked',
          model: 'opus',
        },
      ],
    ]);
    const model = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    expect(model.value).toBe('opus');
    expect(model.disabled).toBe(false);
    expect(peekFirstModel('picked')).toBeNull();
  });

  it('gives a refused first message to the composer alone, so it is never sent a second time', async () => {
    setFirstMessage('refused', 'A bakery site');
    const { field, user, sent, acceptSends, leaveAndReturn } = setup(
      CWD,
      null,
      'The agent is busy.',
      false,
      [],
      'refused',
    );
    expect(await screen.findByText('The agent is busy.')).toBeTruthy();
    await waitFor(() => {
      expect(field().value).toBe('A bakery site');
    });
    expect(peekFirstMessage('refused')).toBeNull();
    acceptSends();
    await user.click(field());
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(2);
    });
    leaveAndReturn();
    await screen.findByRole('textbox', { name: 'Message the agent' });
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(2);
    });
    expect(peekFirstMessage('refused')).toBeNull();
  });

  it('waits for the project folder, then sends the first message exactly once', async () => {
    setFirstMessage('waiting', 'A docs site');
    const { sent, moveTo } = setup(null, null, null, false, [], 'waiting');
    expect(sent('session.send')).toHaveLength(0);
    moveTo(CWD);
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    expect(sent('session.send')[0]).toEqual([
      'session.send',
      { sessionId: RECORDED_SESSION, text: 'A docs site' },
    ]);
  });

  it('streams the reply, steps and changes, offering Stop until the turn ends', async () => {
    const { ask, push, conversation, user, field, sent } = setup();
    await ask('Make the header calmer');
    const events = turn(RECORDINGS.completed, 1);
    push(events.slice(0, 3));
    expect(within(conversation()).getByText('Make the')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(announcer().textContent).toContain('The agent is working.');

    // Typing the next request is fine; Enter does not send it while the turn runs.
    await user.type(field(), 'Next one{Enter}');
    expect(sent('session.send')).toHaveLength(1);

    push(events.slice(3, 6));
    expect(screen.getByRole('button', { name: /Working: Write a\.txt/ })).toBeTruthy();
    push(events.slice(6));
    const steps = screen.getByRole('button', { name: 'Steps 1' });
    expect(steps.getAttribute('aria-expanded')).toBe('false');
    await user.click(steps);
    expect(steps.getAttribute('aria-expanded')).toBe('true');
    const list = document.getElementById(steps.getAttribute('aria-controls') ?? '');
    expect(list?.hidden).toBe(false);
    expect(list?.textContent).toContain('Write a.txt');
    expect(screen.getByRole('button', { name: /Changes\s*1/ })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false);
    expect(announcer().textContent).toContain('The agent replied: Make the header calmer');
  });

  it('adds a line with Shift+Enter instead of sending', async () => {
    const { user, field, sent } = setup();
    await user.type(field(), 'One{Shift>}{Enter}{/Shift}Two');
    expect(field().value).toBe('One\nTwo');
    expect(sent('session.send')).toHaveLength(0);
  });

  it('stops a running turn and lets the next prompt go', async () => {
    const { ask, push, user, sent, field } = setup();
    await ask('Redesign every screen');
    push(RECORDINGS.interrupted.slice(0, 2));
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(sent('session.interrupt')).toEqual([
      ['session.interrupt', { sessionId: RECORDED_SESSION }],
    ]);
    push(RECORDINGS.interrupted.slice(2));
    expect(screen.getByText('Stopped')).toBeTruthy();
    expect(announcer().textContent).toContain('Stopped.');
    await user.type(field(), 'Just the header');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false);
  });

  it('shows a failed turn with its cause and tries the same prompt again', async () => {
    const { ask, push, user, sent } = setup();
    await ask('Read the tokens');
    push(RECORDINGS.errored);
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByText('the claude CLI exited with code 1')).toBeTruthy();
    expect(announcer().textContent).toContain(
      'The agent hit a problem: the claude CLI exited with code 1',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(2);
    });
    expect(sent('session.send')[1]).toEqual([
      'session.send',
      { sessionId: RECORDED_SESSION, text: 'Read the tokens' },
    ]);
  });

  it('offers the next prompts from the reply and puts a chosen one in the composer', async () => {
    const { ask, push, user, field, conversation } = setup();
    await ask('Tighten the hero');
    const base = { sessionId: RECORDED_SESSION, turnId: 1 };
    push([
      { ...base, type: 'started', providerId: 'claude' },
      { ...base, type: 'text', text: 'Set a 600 px measure on the heading.\n\n```frisket-' },
      {
        ...base,
        type: 'text',
        text: 'next\nRun the gate on Home\n- Check the tablet menu next\n```',
      },
      { ...base, type: 'done', reason: 'completed', durationMs: 10 },
    ]);
    expect(within(conversation()).queryByText(/frisket-next/)).toBeNull();
    const next = screen.getByRole('navigation', { name: 'Next prompts' });
    const prompts = within(next).getAllByRole('button');
    expect(prompts.map((button) => button.textContent)).toEqual([
      'Run the gate on Home',
      'Check the tablet menu next',
    ]);
    const chosen = prompts[1];
    if (chosen === undefined) throw new Error('no second prompt');
    await user.click(chosen);
    expect(field().value).toBe('Check the tablet menu next');
    expect(document.activeElement).toBe(field());
    expect(announcer().textContent).toContain(
      'The agent replied: Set a 600 px measure on the heading.',
    );
  });

  it('announces only the newest turn, never the earlier messages', async () => {
    const { ask, push } = setup();
    await ask('Make the header calmer');
    push(turn(RECORDINGS.completed, 1));
    await ask('Now tighten the spacing');
    push(turn(RECORDINGS.completed, 2));
    expect(announcer().textContent.trim()).toBe('The agent replied: Now tighten the spacing');
  });

  it('cannot send until the project folder is known', async () => {
    const { user, field } = setup(null);
    expect(screen.getByText('Opening the project folder.')).toBeTruthy();
    await user.type(field(), 'Hello');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
  });

  it('lets the starter prompts wrap inside the column', () => {
    setup();
    const nav = screen.getByRole('navigation', { name: 'Ways to start' });
    const labels = within(nav)
      .getAllByRole('button')
      .map((button) => button.querySelector('span'));
    expect(labels.filter((label) => !label?.classList.contains('wrap-anywhere'))).toEqual([]);
  });

  it('says why the project folder could not be opened', () => {
    setup(null, 'The project folder is gone.');
    expect(
      screen.getByText('The project folder could not be opened: The project folder is gone.'),
    ).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Ways to start' })).toBeNull();
  });

  it('ends the conversation on a sidecar restart and starts it again, keeping the history', async () => {
    const { ask, push, status, user, sent, conversation } = setup();
    await ask('Make the header calmer');
    push(turn(RECORDINGS.completed, 1).slice(0, 3));
    status({ state: 'restarting', attempt: 1 });
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.getByText('Cut off when the agent restarted')).toBeTruthy();
    expect(announcer().textContent).toContain('The agent restarted, so this conversation ended.');
    await user.click(screen.getByRole('button', { name: 'Start again' }));
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(2);
    });
    expect(sent('session.start')[1]?.[1]).toEqual(sent('session.start')[0]?.[1]);
    expect(
      within(conversation()).getByText('Started again, without the earlier messages'),
    ).toBeTruthy();
    expect(within(conversation()).getByText('Make the')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
  });

  it('drops a failed start report once Start again brings the conversation back', async () => {
    const { ask, status, user, sent, field } = setup(CWD, null, null, false, [2]);
    await ask('Make the header calmer');
    status({ state: 'restarting', attempt: 1 });
    await user.type(field(), 'Try once more');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('The agent could not start.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Start again' }));
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(3);
    });
    await waitFor(() => {
      expect(screen.queryByText('The agent could not start.')).toBeNull();
    });
  });

  it('changes the model of a running chat from the next message, keeping the choice', async () => {
    const { ask, user, push, sent, answers } = setup();
    const model = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    await ask('Hello');
    expect(model.disabled).toBe(false);
    const started = { ...turn(RECORDINGS.completed, 1)[0], model: 'sonnet' } as SessionEvent;
    push([started]);
    // A turn is running on Sonnet: the pick goes to the session at once, the note says when it counts.
    await user.selectOptions(model, 'opus');
    expect(sent('session.setModel')).toEqual([
      ['session.setModel', { sessionId: RECORDED_SESSION, model: 'opus' }],
    ]);
    expect(model.value).toBe('opus');
    const note = await screen.findByText('Used from your next message', { selector: 'span' });
    expect(model.getAttribute('aria-describedby')).toBe(note.id);
    expect(screen.getByTestId('agent-announcer').textContent).toContain(
      'Used from your next message',
    );
    // The running turn is untouched and ends normally; the note goes with it.
    push(turn(RECORDINGS.completed, 1).slice(1));
    await waitFor(() => {
      expect(screen.queryByText('Used from your next message')).toBeNull();
    });
    expect(model.value).toBe('opus');
    // The next message does not start another session, and New chat starts with the kept choice.
    answers['session.start'] = () => ({ sessionId: 'second' });
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(model.value).toBe('opus');
    await user.type(screen.getByRole('textbox', { name: 'Message the agent' }), 'Again');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(2);
    });
    expect(sent('session.start')[1]?.[1]).toMatchObject({ model: 'opus' });
  });

  it('keeps the model on a refused change and shows why', async () => {
    const { ask, user, answers } = setup();
    const model = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    await ask('Hello');
    answers['session.setModel'] = () => {
      throw new Error('claude cannot change the model of a running chat');
    };
    await user.selectOptions(model, 'opus');
    expect(
      await screen.findByText('claude cannot change the model of a running chat'),
    ).toBeTruthy();
    expect(model.value).toBe('sonnet');
  });

  it('holds the model with a visible reason when the provider cannot switch', async () => {
    const { ask, user } = setup(CWD, null, null, false, [], undefined, DEFAULT_SETTINGS, false);
    const model = await screen.findByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    await waitFor(() => {
      expect(model.disabled).toBe(false);
    });
    await ask('Hello');
    expect(model.disabled).toBe(true);
    const reason = screen.getByText('This provider keeps one model per chat');
    expect(model.getAttribute('aria-describedby')).toBe(reason.id);
    expect(screen.getByTestId('agent-announcer').textContent).not.toContain('one model');
    // New chat starts over: the picker is free again and the reason is gone.
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(model.disabled).toBe(false);
    expect(screen.queryByText('This provider keeps one model per chat')).toBeNull();
    expect(screen.getByText('Ask for a change to this site.')).toBeTruthy();
  });

  it('says in the transcript where a turn switched to another model', async () => {
    const { ask, push, conversation } = setup();
    await screen.findByRole('combobox', { name: 'Model' });
    await ask('Hello');
    const first = turn(RECORDINGS.completed, 1);
    push([{ ...first[0], model: 'sonnet' } as SessionEvent, ...first.slice(1)]);
    const second = turn(RECORDINGS.completed, 2);
    push([{ ...second[0], model: 'opus' } as SessionEvent, ...second.slice(1)]);
    expect(within(conversation()).getByText('Switched to Opus').tagName).toBe('P');
  });

  it('starts the chat in the mode its menu shows, the settings default until changed', async () => {
    const { ask, user, sent } = setup();
    const mode = await screen.findByRole<HTMLSelectElement>('combobox', {
      name: 'When to ask you in this chat',
    });
    await waitFor(() => {
      expect(mode.value).toBe('ask-before-shell');
    });
    await user.selectOptions(mode, 'trust-project');
    expect(mode.value).toBe('trust-project');
    await ask('Hello');
    expect(sent('session.start')[0]?.[1]).toMatchObject({ permissionMode: 'trust-project' });
    // Before the session existed the choice went with the start, not as a switch.
    expect(sent('session.setPermissionMode')).toEqual([]);
  });

  it("turns on Don't ask for the open chat only after the warning, and marks it", async () => {
    const { ask, user, sent } = setup();
    await ask('Hello');
    const mode = screen.getByRole<HTMLSelectElement>('combobox', {
      name: 'When to ask you in this chat',
    });
    await user.selectOptions(mode, 'dont-ask');
    const dialog = await screen.findByRole('dialog', { name: "Turn on Don't ask?" });
    expect(dialog.textContent).toContain('Only this chat changes.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(mode.value).toBe('ask-before-shell');
    expect(sent('session.setPermissionMode')).toEqual([]);

    await user.selectOptions(mode, 'dont-ask');
    await user.click(await screen.findByRole('button', { name: "Turn on Don't ask" }));
    await waitFor(() => {
      expect(sent('session.setPermissionMode')).toEqual([
        ['session.setPermissionMode', { sessionId: RECORDED_SESSION, mode: 'dont-ask' }],
      ]);
    });
    // The marker: the chip reads Don't ask and says what that means to a screen reader.
    expect(mode.value).toBe('dont-ask');
    expect(mode.selectedOptions[0]?.textContent).toBe("Don't ask");
    expect(mode.getAttribute('aria-describedby')).not.toBeNull();
    const note = document.getElementById(mode.getAttribute('aria-describedby') ?? '');
    expect(note?.textContent).toContain('runs without asking');

    // Leaving it needs no warning; a new chat goes back to the settings default.
    await user.selectOptions(mode, 'always-ask');
    await waitFor(() => {
      expect(sent('session.setPermissionMode')).toHaveLength(2);
    });
    await user.selectOptions(mode, 'dont-ask');
    await user.click(await screen.findByRole('button', { name: "Turn on Don't ask" }));
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    await waitFor(() => {
      expect(mode.value).toBe('ask-before-shell');
    });
  });

  it('offers a session approval only while the chat keeps approvals', async () => {
    const { ask, user, push } = setup();
    await ask('Build the site');
    const mode = screen.getByRole<HTMLSelectElement>('combobox', {
      name: 'When to ask you in this chat',
    });
    await user.selectOptions(mode, 'always-ask');
    push([bashRequest()]);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: SESSION_BUTTON })).toBeNull();
  });

  it('keeps each project folder to its own conversation', async () => {
    const { ask, push, sent, moveTo, conversation } = setup();
    await ask('Make the header calmer');
    push(turn(RECORDINGS.completed, 1).slice(0, 3));
    moveTo('/Users/ada/atlas');
    expect(within(conversation()).queryByText('Make the')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    await ask('Calm the footer');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(2);
    });
    expect(sent('session.start')[1]?.[1]).toMatchObject({ cwd: '/Users/ada/atlas' });
    expect(sent('session.send')[1]).toEqual([
      'session.send',
      { sessionId: 'session-2', text: 'Calm the footer' },
    ]);
    moveTo(CWD);
    expect(within(conversation()).getByText('Make the')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
  });

  it('finds the running turn again after leaving the screen mid-turn', async () => {
    const { ask, push, sent, user, leaveAndReturn, conversation } = setup();
    await ask('Make the header calmer');
    push(turn(RECORDINGS.completed, 1).slice(0, 3));
    leaveAndReturn();
    expect(within(conversation()).getByText('Make the')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(sent('session.interrupt')).toEqual([
      ['session.interrupt', { sessionId: RECORDED_SESSION }],
    ]);
    expect(sent('session.start')).toHaveLength(1);
  });

  it('shows a start still in flight as sending when the panel comes back', async () => {
    const { user, field, sent, leaveAndReturn, releaseStart } = setup(CWD, null, null, true);
    await user.type(field(), 'Make the header calmer');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(1);
    });
    leaveAndReturn();
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send' });
    expect(send.getAttribute('aria-busy')).toBe('true');
    expect(send.disabled).toBe(true);
    await user.type(field(), 'And the footer');
    await user.keyboard('{Enter}');
    expect(send.disabled).toBe(true);
    expect(sent('session.start')).toHaveLength(1);
    expect(field().value).toBe('And the footer');
    releaseStart();
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    expect(sent('session.start')).toHaveLength(1);
  });

  it('reports a start that failed while away in the returned panel and gives the prompt back', async () => {
    const { user, field, sent, leaveAndReturn, failStart } = setup(CWD, null, null, true);
    await user.type(field(), 'Make the header calmer');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(1);
    });
    leaveAndReturn();
    failStart('The agent could not start.');
    expect(await screen.findByText('The agent could not start.')).toBeTruthy();
    await waitFor(() => {
      expect(field().value).toBe('Make the header calmer');
    });
    expect(sent('session.send')).toHaveLength(0);
  });

  it("does not show one folder's failed start in another folder", async () => {
    const { user, field, sent, moveTo, failStart } = setup(CWD, null, null, true);
    await user.type(field(), 'Make the header calmer');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.start')).toHaveLength(1);
    });
    moveTo('/Users/ada/other');
    failStart('The agent could not start.');
    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
    });
    expect(screen.queryByText('The agent could not start.')).toBeNull();
    expect(field().value).toBe('');
    moveTo(CWD);
    expect(await screen.findByText('The agent could not start.')).toBeTruthy();
    await waitFor(() => {
      expect(field().value).toBe('Make the header calmer');
    });
  });

  it('shows why a prompt was refused and gives it back to the composer', async () => {
    const { ask, field } = setup(CWD, null, 'The agent is busy.');
    await ask('Make the header calmer');
    // A long unbroken error wraps inside the column instead of pushing it wider.
    expect(
      (await screen.findByText('The agent is busy.')).classList.contains('wrap-anywhere'),
    ).toBe(true);
    expect(field().value).toBe('Make the header calmer');
    expect(field().getAttribute('aria-describedby')).toContain('agent-error');
  });
});

const ids = { sessionId: RECORDED_SESSION, turnId: 1 };

const bashRequest = (
  timeoutMs = 120_000,
  requestId = 'perm-1',
  command = 'pnpm build',
): SessionEvent => ({
  type: 'permission-request',
  ...ids,
  requestId,
  toolName: 'Bash',
  inputSummary: JSON.stringify({ command }),
  projectPath: CWD,
  timeoutMs,
  preview: { kind: 'command', command, truncated: false },
  grantScope: 'exact-command',
  canAllowSession: true,
});

const SESSION_BUTTON = 'Allow this exact command for this chat';

const resolved = (
  outcome: 'allow-once' | 'deny' | 'timed-out',
  requestId = 'perm-1',
): SessionEvent => ({
  type: 'permission-resolved',
  ...ids,
  requestId,
  outcome,
});

describe('AgentPanel permission prompt', () => {
  it.each([
    ['Deny', 'deny', 'Denied'],
    ['Allow once', 'allow-once', 'Allowed once'],
    [SESSION_BUTTON, 'allow-session', 'Allowed this exact command for this chat'],
  ] as const)('answers %s with session.permission-reply', async (label, decision, recorded) => {
    const { ask, push, user, sent } = setup();
    await ask('Build the site');
    push([bashRequest()]);
    const card = screen.getByRole('region', { name: 'Run this command?' });
    expect(within(card).getByText('pnpm build')).toBeTruthy();
    expect(within(card).getByText(CWD)).toBeTruthy();
    expect(within(card).getByText('Bash')).toBeTruthy();
    await user.click(within(card).getByRole('button', { name: label }));
    expect(sent('session.permission-reply')).toEqual([
      ['session.permission-reply', { sessionId: RECORDED_SESSION, requestId: 'perm-1', decision }],
    ]);
    push([{ type: 'permission-resolved', ...ids, requestId: 'perm-1', outcome: decision }]);
    expect(screen.queryByRole('region', { name: 'Run this command?' })).toBeNull();
    expect(within(screen.getByRole('article')).getByText(recorded)).toBeTruthy();
  });

  it('puts focus on Deny, and Enter never approves', async () => {
    const { ask, push, user, sent } = setup();
    await ask('Build the site');
    push([bashRequest()]);
    expect(document.activeElement?.textContent).toBe('Deny');
    const allow = screen.getByRole('button', { name: 'Allow once' });
    allow.focus();
    await user.keyboard('{Enter}');
    const session = screen.getByRole('button', { name: SESSION_BUTTON });
    session.focus();
    await user.keyboard('{Enter}');
    expect(sent('session.permission-reply')).toHaveLength(0);
    allow.focus();
    await user.keyboard(' ');
    expect(sent('session.permission-reply')).toEqual([
      [
        'session.permission-reply',
        { sessionId: RECORDED_SESSION, requestId: 'perm-1', decision: 'allow-once' },
      ],
    ]);
  });

  it('moves focus to the recorded answer when the request ends under it', async () => {
    const { ask, push, user } = setup();
    await ask('Build the site');
    push([bashRequest()]);
    await user.click(screen.getByRole('button', { name: 'Deny' }));
    push([resolved('deny')]);
    expect(document.activeElement?.textContent).toContain('Denied');
  });

  it('announces the ask once with its deadline, then the answer', async () => {
    const { ask, push } = setup();
    await ask('Build the site');
    push([bashRequest()]);
    expect(announcer().textContent).toContain(
      'The agent asks to run a command. It is denied if you do not answer within 2 minutes.',
    );
    // The ticking clock is hidden from screen readers; only the region speaks.
    expect(screen.getByText('Denied in 2:00').getAttribute('aria-hidden')).toBe('true');
    push([resolved('allow-once')]);
    expect(announcer().textContent).toContain('Allowed once: run a command.');
  });

  it('reminds once when the time is nearly up', async () => {
    const { ask, push } = setup();
    await ask('Build the site');
    push([bashRequest(30_000)]);
    expect(announcer().textContent).toContain('30 seconds left to answer.');
  });

  it('closes a timed-out request and shows that it was denied', async () => {
    const { ask, push } = setup();
    await ask('Build the site');
    push([
      bashRequest(),
      resolved('timed-out'),
      {
        type: 'error',
        ...ids,
        code: 'permission-timeout',
        message: 'nobody answered the Bash permission request within 120000 ms',
        retryable: false,
      },
    ]);
    expect(screen.queryByRole('region', { name: 'Run this command?' })).toBeNull();
    expect(screen.getByText('Denied, no answer in 2 minutes')).toBeTruthy();
    expect(announcer().textContent).toContain(
      'The agent hit a problem: The permission request went unanswered, so the turn stopped.',
    );
  });

  it('offers no session approval in the mode that always asks', async () => {
    const { ask, push } = setup(CWD, null, null, false, [], undefined, {
      ...DEFAULT_SETTINGS,
      permissionMode: 'always-ask',
    });
    await ask('Build the site');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    });
    push([bashRequest()]);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: SESSION_BUTTON })).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy();
  });

  it('offers no session approval while settings still load', async () => {
    const { ask, push } = setup(CWD, null, null, false, [], undefined, 'loading');
    await ask('Build the site');
    push([bashRequest()]);
    expect(screen.getByRole('button', { name: 'Allow once' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: SESSION_BUTTON })).toBeNull();
  });

  it('with two requests open, says how many wait and moves focus to the next one', async () => {
    const { ask, push, user } = setup();
    await ask('Build the site');
    push([bashRequest(), bashRequest(120_000, 'perm-2', 'pnpm test')]);
    expect(announcer().textContent).toContain('2 requests waiting.');
    const [first, second] = screen.getAllByRole('button', { name: 'Deny' });
    if (first === undefined || second === undefined) throw new Error('expected two open cards');
    // The oldest request keeps focus; the new one does not pull it away.
    expect(document.activeElement).toBe(first);
    await user.click(first);
    push([resolved('deny')]);
    expect(document.activeElement).toBe(second);
    expect(announcer().textContent).not.toContain('requests waiting');
  });

  it('shows a refused answer and lets the person answer again', async () => {
    const { ask, push, user, answers } = setup();
    answers['session.permission-reply'] = () => {
      throw new Error('no open permission request "perm-1"');
    };
    await ask('Build the site');
    push([bashRequest()]);
    await user.click(screen.getByRole('button', { name: 'Deny' }));
    expect(
      await screen.findByText(/The answer did not reach the agent: no open permission request/),
    ).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Deny' }).disabled).toBe(false);
  });

  it('shows the old and new text of a file edit, collapsing a long one', async () => {
    const { ask, push, user } = setup();
    await ask('Edit the page');
    const long = Array.from({ length: 12 }, (_, line) => `line ${String(line)}`).join('\n');
    push([
      {
        type: 'permission-request',
        ...ids,
        requestId: 'perm-1',
        toolName: 'Edit',
        inputSummary: '{}',
        projectPath: CWD,
        timeoutMs: 120_000,
        preview: {
          kind: 'file-write',
          path: `${CWD}/index.html`,
          before: '<h1>Hi</h1>',
          after: long,
          truncated: true,
        },
      },
    ]);
    const card = screen.getByRole('region', { name: 'Change index.html?' });
    expect(within(card).getByText('Removed:')).toBeTruthy();
    expect(within(card).getByText('<h1>Hi</h1>')).toBeTruthy();
    expect(within(card).getByText(/Cut short/)).toBeTruthy();
    const toggle = within(card).getByRole('button', {
      name: 'Show 37 more characters on 5 more lines',
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(card).queryByRole('region', { name: 'Changes' })).toBeNull();
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(card).getByRole('region', { name: 'Changes' }).tabIndex).toBe(0);
  });
});

describe('AgentPanel attachments', () => {
  const shot = () => fileOf(SIGNATURES.jpeg, 'shot.jpg', 'image/jpeg');
  const IMAGE = { mediaType: 'image/png' as const, data: PNG_1X1 };
  const composerBox = () => field().closest('div') as HTMLElement;
  const field = (): HTMLTextAreaElement =>
    screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message the agent' });

  it('takes a pasted picture, shows it with a named remove button, and sends it with the message', async () => {
    const { user, sent } = setup();
    const clipboardData = { files: [shot()], getData: () => '' };
    const notPrevented = fireEvent.paste(field(), { clipboardData });
    expect(notPrevented).toBe(false);
    const row = await screen.findByRole('list', { name: 'Attached images' });
    expect(within(row).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Remove shot.jpg' })).toBeTruthy();
    await user.type(field(), 'Match this look');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.send')).toEqual([
        ['session.send', { sessionId: RECORDED_SESSION, text: 'Match this look', images: [IMAGE] }],
      ]);
    });
    // The row is empty again, and the sent message shows its picture in the transcript.
    expect(screen.queryByRole('button', { name: 'Remove shot.jpg' })).toBeNull();
    const turnView = await screen.findByRole('article', { name: 'Turn 1' });
    expect(within(turnView).getByRole('img', { name: 'Attached image: shot.jpg' })).toBeTruthy();
  });

  it('leaves a paste of plain text alone', () => {
    setup();
    const notPrevented = fireEvent.paste(field(), {
      clipboardData: { files: [], getData: () => 'https://example.com/a.png' },
    });
    expect(notPrevented).toBe(true);
    expect(screen.queryByRole('list', { name: 'Attached images' })).toBeNull();
  });

  it('takes a dropped file and a picked file, and each can be removed from the keyboard', async () => {
    const { user } = setup();
    fireEvent.dragOver(composerBox(), { dataTransfer: { types: ['Files'], files: [] } });
    fireEvent.drop(composerBox(), {
      dataTransfer: {
        types: ['Files'],
        files: [fileOf(SIGNATURES.png, 'dropped.png', 'image/png')],
      },
    });
    await screen.findByRole('button', { name: 'Remove dropped.png' });
    await user.upload(
      screen.getByTestId('attach-input'),
      fileOf(SIGNATURES.webp, 'picked.webp', 'image/webp'),
    );
    const remove = await screen.findByRole('button', { name: 'Remove picked.webp' });
    remove.focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: 'Remove picked.webp' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove dropped.png' })).toBeTruthy();
  });

  it('refuses an SVG and a fake PNG with a message, and takes nothing', async () => {
    setup();
    fireEvent.paste(field(), {
      clipboardData: {
        files: [
          fileOf(SVG, 'logo.svg', 'image/svg+xml'),
          fileOf('just text', 'fake.png', 'image/png'),
        ],
        getData: () => '',
      },
    });
    const note = await screen.findByRole('status');
    await waitFor(() => {
      expect(note.textContent).toContain('is not a PNG, JPEG, WebP or GIF image.');
    });
    expect(screen.queryByRole('list', { name: 'Attached images' })).toBeNull();
  });

  it('holds at most three pictures a message and says so', async () => {
    const { user } = setup();
    const four = ['a', 'b', 'c', 'd'].map((name) =>
      fileOf(SIGNATURES.png, `${name}.png`, 'image/png'),
    );
    await user.upload(screen.getByTestId('attach-input'), four);
    const row = await screen.findByRole('list', { name: 'Attached images' });
    await waitFor(() => {
      expect(within(row).getAllByRole('listitem')).toHaveLength(3);
    });
    expect(screen.getByRole('status').textContent).toBe(
      'A message holds up to 3 images, so 1 image was left out.',
    );
    const clip = screen.getByRole('button', { name: 'Attach images (the message is full)' });
    expect((clip as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends the pictures attached on Home with the first message, once', async () => {
    const attachment = {
      id: 'a1',
      name: 'home.png',
      thumbnail: 'data:image/png;base64,AAAA',
      image: IMAGE,
    } as const;
    setFirstMessage('with-images', 'A bakery site', null, [attachment]);
    const { sent } = setup(CWD, null, null, false, [], 'with-images');
    await waitFor(() => {
      expect(sent('session.send')).toEqual([
        ['session.send', { sessionId: RECORDED_SESSION, text: 'A bakery site', images: [IMAGE] }],
      ]);
    });
    expect(peekFirstImages('with-images')).toEqual([]);
    expect(await screen.findByRole('img', { name: 'Attached image: home.png' })).toBeTruthy();
  });

  it('gives the pictures back with the text when the first session cannot start', async () => {
    const attachment = {
      id: 'attachment-900',
      name: 'home.png',
      thumbnail: 'data:image/png;base64,AAAA',
      image: IMAGE,
    } as const;
    setFirstMessage('start-fails', 'A bakery site', null, [attachment]);
    const { sent } = setup(CWD, null, null, false, [1], 'start-fails');
    await waitFor(() => {
      expect(field().value).toBe('A bakery site');
    });
    expect(await screen.findByRole('button', { name: 'Remove home.png' })).toBeTruthy();
    expect(sent('session.send')).toEqual([]);
  });

  it('tries a failed turn again with its own pictures and leaves the composer alone', async () => {
    const { user, push, sent } = setup();
    fireEvent.paste(field(), { clipboardData: { files: [shot()], getData: () => '' } });
    await screen.findByRole('button', { name: 'Remove shot.jpg' });
    await user.type(field(), 'Match this look');
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(1);
    });
    push(RECORDINGS.errored);
    // Something else is typed and attached while the failed turn waits.
    await user.type(field(), 'Next idea');
    await user.upload(
      screen.getByTestId('attach-input'),
      fileOf(SIGNATURES.png, 'staged.png', 'image/png'),
    );
    await screen.findByRole('button', { name: 'Remove staged.png' });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(sent('session.send')).toHaveLength(2);
    });
    expect(sent('session.send')[1]).toEqual([
      'session.send',
      { sessionId: RECORDED_SESSION, text: 'Match this look', images: [IMAGE] },
    ]);
    expect(field().value).toBe('Next idea');
    expect(screen.getByRole('button', { name: 'Remove staged.png' })).toBeTruthy();
  });

  it('moves focus on after a picture is removed, and to the field after the last one', async () => {
    const { user } = setup();
    await user.upload(screen.getByTestId('attach-input'), [
      fileOf(SIGNATURES.png, 'a.png', 'image/png'),
      fileOf(SIGNATURES.png, 'b.png', 'image/png'),
    ]);
    const first = await screen.findByRole('button', { name: 'Remove a.png' });
    await screen.findByRole('button', { name: 'Remove b.png' });
    first.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove b.png' }));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(field());
  });

  it('names every refused file in one notice', async () => {
    setup();
    fireEvent.paste(field(), {
      clipboardData: {
        files: [fileOf(SVG, 'logo.svg', 'image/svg+xml'), fileOf('text', 'fake.png', 'image/png')],
        getData: () => '',
      },
    });
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toBe(
        'logo.svg is not a PNG, JPEG, WebP or GIF image. fake.png is not a PNG, JPEG, WebP or GIF image.',
      );
    });
  });

  it('will not send a message longer than a turn takes, and says so', async () => {
    const { user } = setup();
    fireEvent.change(field(), { target: { value: 'a'.repeat(TURN_TEXT_MAX_CHARS) } });
    expect(screen.getByRole('status').textContent).toContain('shorten it to send');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);
    await user.keyboard('{Enter}');
    fireEvent.change(field(), { target: { value: 'short' } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false);
  });
});
