import type { SessionEvent } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { RECORDED_SESSION, RECORDINGS } from './fixtures/session-recordings.ts';
import {
  canResume,
  INITIAL_SESSIONS_STATE,
  type SessionAction,
  sessionsReducer,
  type SessionsState,
} from './session-state.ts';

const START = { providerId: 'claude', cwd: '/Users/ada/ledgerly', model: 'sonnet' };

function run(actions: readonly SessionAction[], from = INITIAL_SESSIONS_STATE): SessionsState {
  return actions.reduce(sessionsReducer, from);
}

const opened: SessionAction = {
  type: 'session-opened',
  sessionId: RECORDED_SESSION,
  startParams: START,
};

const events = (list: readonly SessionEvent[]): SessionAction[] =>
  list.map((event) => ({ type: 'session-event', event }));

function replay(list: readonly SessionEvent[]): SessionsState {
  return run([opened, ...events(list)]);
}

function session(state: SessionsState, id = RECORDED_SESSION) {
  const found = state.sessions[id];
  if (found === undefined) throw new Error(`no session ${id}`);
  return found;
}

describe('replaying recorded sessions', () => {
  it('folds two finished turns into text, a tool call with its result, a file edit and usage', () => {
    const view = session(replay(RECORDINGS.completed));
    expect(view.status).toBe('idle');
    expect(view.turns.map((turn) => [turn.turnId, turn.status])).toEqual([
      [1, 'completed'],
      [2, 'completed'],
    ]);
    const [first] = view.turns;
    expect(first?.blocks).toEqual([
      { kind: 'text', text: 'Make the header calmer' },
      {
        kind: 'tool',
        toolUseId: 'fake-tool-1',
        toolName: 'Write',
        input: { file_path: 'a.txt' },
        result: { isError: false, content: 'written' },
      },
    ]);
    expect(first?.fileEdits).toEqual([
      { toolUseId: 'fake-tool-1', path: 'a.txt', operation: 'create' },
    ]);
    expect(first?.usage).toMatchObject({ inputTokens: 22, outputTokens: 22, costUsd: 0 });
    expect(first?.result).toBe('Make the header calmer');
    expect(first?.error).toBeNull();
  });

  it('ends an interrupted turn as interrupted with the text it had so far', () => {
    const view = session(replay(RECORDINGS.interrupted));
    expect(view.status).toBe('idle');
    expect(view.turns).toHaveLength(1);
    expect(view.turns[0]).toMatchObject({
      status: 'interrupted',
      blocks: [{ kind: 'text', text: 'Redesign ' }],
      result: null,
    });
  });

  it('ends an errored turn as failed, keeping the unanswered tool call', () => {
    const view = session(replay(RECORDINGS.errored));
    expect(view.status).toBe('idle');
    expect(view.turns[0]).toMatchObject({
      status: 'failed',
      error: {
        code: 'provider-failure',
        message: 'the claude CLI exited with code 1',
        retryable: false,
      },
      blocks: [
        { kind: 'text', text: 'Reading the tokens' },
        { kind: 'tool', toolName: 'Read', result: null },
      ],
    });
  });

  it('shows a session as running from the started event until the turn ends', () => {
    const list = RECORDINGS.completed;
    const terminal = list.findIndex((event) => event.type === 'done');
    for (let at = 1; at <= terminal; at += 1) {
      expect(session(replay(list.slice(0, at))).status).toBe('running');
    }
    expect(session(replay(list.slice(0, terminal + 1))).status).toBe('idle');
  });

  it('takes the model from the started event', () => {
    const [started, ...rest] = RECORDINGS.completed;
    if (started?.type !== 'started') throw new Error('the recording opens with started');
    const state = run([
      opened,
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      { type: 'send-accepted', sessionId: RECORDED_SESSION, turnId: 1, text: 'Hi' },
      ...events([{ ...started, model: 'opus' }, ...rest]),
    ]);
    expect(session(state).turns[0]?.model).toBe('opus');
    expect(session(replay(RECORDINGS.completed)).turns[0]?.model).toBeNull();
  });

  it('ignores events for a turn that has already ended', () => {
    const done = replay(RECORDINGS.completed.slice(0, 10));
    expect(session(done).turns[0]?.status).toBe('completed');
    const late = run(
      events([
        {
          type: 'error',
          sessionId: RECORDED_SESSION,
          turnId: 1,
          code: 'provider-failure',
          message: 'late',
          retryable: false,
        },
        { type: 'text', sessionId: RECORDED_SESSION, turnId: 1, text: ' and more' },
      ]),
      done,
    );
    expect(session(late).turns[0]).toEqual(session(done).turns[0]);
  });

  it('ignores events for a session it does not know', () => {
    const state = run(events(RECORDINGS.completed));
    expect(state).toBe(INITIAL_SESSIONS_STATE);
  });
});

describe('sending a prompt', () => {
  it('goes from sending to running to idle, and keeps the prompt on the turn', () => {
    const sending = run([opened, { type: 'send-requested', sessionId: RECORDED_SESSION }]);
    expect(session(sending).status).toBe('sending');
    const [started, ...rest] = RECORDINGS.interrupted;
    if (started === undefined) throw new Error('empty recording');
    // The started event can arrive before the send answer; the session stays sending until then.
    const early = run(events([started]), sending);
    expect(session(early).status).toBe('sending');
    const accepted = run(
      [{ type: 'send-accepted', sessionId: RECORDED_SESSION, turnId: 1, text: 'Redesign it' }],
      early,
    );
    expect(session(accepted).status).toBe('running');
    expect(session(accepted).turns[0]?.prompt).toBe('Redesign it');
    expect(session(run(events(rest), accepted)).status).toBe('idle');
  });

  it('keeps the prompt when the turn ended before the send answer came back', () => {
    const state = run([
      opened,
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      ...events(RECORDINGS.errored),
      { type: 'send-accepted', sessionId: RECORDED_SESSION, turnId: 1, text: 'Read the tokens' },
    ]);
    expect(session(state).status).toBe('idle');
    expect(session(state).turns[0]).toMatchObject({ status: 'failed', prompt: 'Read the tokens' });
  });

  it('keeps the attached pictures for retry while a turn runs or failed, and only their previews once it ended', () => {
    const attachments = [
      {
        name: 'a.png',
        thumbnail: 'data:image/png;base64,AAAA',
        image: { mediaType: 'image/png' as const, data: 'x' },
      },
    ];
    const send: SessionAction = {
      type: 'send-accepted',
      sessionId: RECORDED_SESSION,
      turnId: 1,
      text: 'Hi',
      attachments,
    };
    const running = run([opened, { type: 'send-requested', sessionId: RECORDED_SESSION }, send]);
    expect(session(running).turns[0]?.attachments).toEqual(attachments);
    const failed = run([
      opened,
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      ...events(RECORDINGS.errored),
      send,
    ]);
    expect(session(failed).turns[0]?.attachments).toEqual(attachments);
    const done = run([
      opened,
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      send,
      ...events(RECORDINGS.completed),
    ]);
    expect(session(done).turns[0]?.attachments).toEqual([{ ...attachments[0], image: null }]);
  });

  it('lets go of the full images of an older turn when a new one starts', () => {
    const pic = {
      name: 'a.png',
      thumbnail: 'data:image/png;base64,AAAA',
      image: { mediaType: 'image/png' as const, data: 'x' },
    };
    const turn = (turnId: number): SessionAction => ({
      type: 'send-accepted',
      sessionId: RECORDED_SESSION,
      turnId,
      text: 'Hi',
      attachments: [pic],
    });
    const state = run([
      opened,
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      turn(1),
      ...events(RECORDINGS.errored),
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      turn(2),
    ]);
    const [older, newer] = session(state).turns;
    expect(older?.attachments).toEqual([{ ...pic, image: null }]);
    expect(newer?.attachments).toEqual([pic]);
  });

  it('shows a refused prompt and clears it on the next send', () => {
    const refused = run([
      opened,
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      { type: 'send-failed', sessionId: RECORDED_SESSION, message: 'session-busy' },
    ]);
    expect(session(refused)).toMatchObject({ status: 'idle', sendError: 'session-busy' });
    const again = run([{ type: 'send-requested', sessionId: RECORDED_SESSION }], refused);
    expect(session(again).sendError).toBeNull();
  });
});

describe('closing and losing sessions', () => {
  const midTurn = RECORDINGS.completed.slice(0, 3);

  it('closes every live session on a sidecar restart and leaves no turn running', () => {
    const state = run([
      opened,
      ...events(midTurn),
      { type: 'sidecar-status', status: { state: 'restarting', attempt: 1 } },
    ]);
    const view = session(state);
    expect(view).toMatchObject({ status: 'closed', closedBy: 'sidecar-restart' });
    expect(view.turns.map((turn) => turn.status)).toEqual(['cut-off']);
    expect(view.turns[0]?.blocks).toEqual([{ kind: 'text', text: 'Make the ' }]);
    expect(canResume(view)).toBe(true);
    expect(state.sidecar).toEqual({ state: 'restarting', attempt: 1 });
  });

  it.each([
    [{ state: 'stopped' } as const],
    [{ state: 'failed', message: 'gave up' } as const],
    [{ state: 'starting' } as const],
  ])('treats %o as losing the sessions too', (status) => {
    const state = run([opened, ...events(midTurn), { type: 'sidecar-status', status }]);
    expect(session(state).closedBy).toBe('sidecar-restart');
  });

  it('keeps sessions open when the sidecar reports ready', () => {
    const ready = { state: 'ready', protocolVersion: 1, sidecarVersion: '0.1.0' } as const;
    const state = run([opened, ...events(midTurn), { type: 'sidecar-status', status: ready }]);
    expect(session(state).status).toBe('running');
  });

  it('drops late events for a session lost in a restart', () => {
    const lost = run([
      opened,
      ...events(midTurn),
      { type: 'sidecar-status', status: { state: 'stopped' } },
    ]);
    const after = run(events(RECORDINGS.completed.slice(3)), lost);
    expect(after).toBe(lost);
  });

  it('cuts off a turn whose send answer arrives after a restart closed the session', () => {
    const state = run([
      opened,
      { type: 'send-requested', sessionId: RECORDED_SESSION },
      { type: 'sidecar-status', status: { state: 'restarting', attempt: 1 } },
      { type: 'send-accepted', sessionId: RECORDED_SESSION, turnId: 1, text: 'Crash it' },
    ]);
    const view = session(state);
    expect(view).toMatchObject({ status: 'closed', closedBy: 'sidecar-restart' });
    expect(view.turns.map((turn) => [turn.status, turn.prompt])).toEqual([['cut-off', 'Crash it']]);
  });

  it('cuts off a turn that first shows up after the user closed the session', () => {
    const state = run([
      opened,
      ...events(RECORDINGS.completed.slice(0, 10)),
      { type: 'session-closed', sessionId: RECORDED_SESSION },
      ...events(RECORDINGS.completed.slice(10, 12)),
    ]);
    const view = session(state);
    expect(view.status).toBe('closed');
    expect(view.turns.map((turn) => turn.status)).toEqual(['completed', 'cut-off']);
  });

  it('closes a single lost session so it can be started again', () => {
    const state = run([opened, { type: 'session-lost', sessionId: RECORDED_SESSION }]);
    expect(session(state)).toMatchObject({ status: 'closed', closedBy: 'sidecar-restart' });
    expect(canResume(session(state))).toBe(true);
  });

  it('cuts off a running turn when the user closes the session, and cannot resume it', () => {
    const state = run([
      opened,
      ...events(midTurn),
      { type: 'session-closed', sessionId: RECORDED_SESSION },
    ]);
    const view = session(state);
    expect(view).toMatchObject({ status: 'closed', closedBy: 'user' });
    expect(view.turns[0]?.status).toBe('cut-off');
    expect(canResume(view)).toBe(false);
  });

  it('links a resumed session to the one it continues, which can then not resume again', () => {
    const state = run([
      opened,
      { type: 'sidecar-status', status: { state: 'restarting', attempt: 1 } },
      {
        type: 'session-opened',
        sessionId: 'next',
        startParams: START,
        resumedFrom: RECORDED_SESSION,
      },
    ]);
    expect(session(state, 'next')).toMatchObject({
      status: 'idle',
      resumedFrom: RECORDED_SESSION,
      startParams: START,
    });
    expect(session(state).resumedBy).toBe('next');
    expect(canResume(session(state))).toBe(false);
    expect(state.order).toEqual([RECORDED_SESSION, 'next']);
  });
});

describe('conversations', () => {
  it('keeps one newest session per place and forgets it on null', () => {
    const state = run([
      { type: 'conversation-set', key: '/a', sessionId: 'one' },
      { type: 'conversation-set', key: '/b', sessionId: 'two' },
      { type: 'conversation-set', key: '/a', sessionId: 'three' },
      { type: 'conversation-set', key: '/b', sessionId: null },
    ]);
    expect(state.conversations).toEqual({ '/a': 'three' });
    expect(
      sessionsReducer(state, { type: 'conversation-set', key: '/a', sessionId: 'three' }),
    ).toBe(state);
  });
});

describe('pending starts', () => {
  it('marks a place while its start is in flight and clears it when settled', () => {
    const pending = sessionsReducer(INITIAL_SESSIONS_STATE, {
      type: 'start-pending',
      key: '/a',
      pending: true,
    });
    expect(pending.pendingStarts).toEqual({ '/a': true });
    expect(sessionsReducer(pending, { type: 'start-pending', key: '/a', pending: true })).toBe(
      pending,
    );
    const settled = sessionsReducer(pending, { type: 'start-pending', key: '/a', pending: false });
    expect(settled.pendingStarts).toEqual({});
  });
});

describe('permission requests', () => {
  const ids = { sessionId: RECORDED_SESSION, turnId: 1 };
  const started: SessionEvent = { type: 'started', ...ids, providerId: 'claude' };
  const request = (requestId: string): SessionAction => ({
    type: 'session-event',
    receivedAt: 1_000,
    event: {
      type: 'permission-request',
      ...ids,
      requestId,
      toolName: 'Bash',
      inputSummary: '{"command":"ls"}',
      projectPath: START.cwd,
      timeoutMs: 120_000,
      preview: { kind: 'command', command: 'ls', truncated: false },
    },
  });
  const statuses = (state: SessionsState) =>
    session(state).turns[0]?.blocks.flatMap((block) =>
      block.kind === 'permission' ? [[block.requestId, block.status]] : [],
    );

  it('adds the request where it was asked, with its deadline, and records the answer', () => {
    const state = run([
      opened,
      ...events([started]),
      request('p1'),
      ...events([{ type: 'permission-resolved', ...ids, requestId: 'p1', outcome: 'deny' }]),
    ]);
    expect(session(state).turns[0]?.blocks[0]).toMatchObject({
      kind: 'permission',
      toolName: 'Bash',
      deadline: 121_000,
      preview: { kind: 'command', command: 'ls' },
      status: 'deny',
      live: true,
      grantScope: 'tool',
      canAllowSession: true,
    });
  });

  it('records an open request as timed out when the turn fails with permission-timeout', () => {
    const state = run([
      opened,
      ...events([started]),
      request('p1'),
      ...events([
        {
          type: 'error',
          ...ids,
          code: 'permission-timeout',
          message: 'no answer',
          retryable: false,
        },
      ]),
    ]);
    expect(statuses(state)).toEqual([['p1', 'timed-out']]);
  });

  it('lets the crop go when a turn ends, and keeps it for Try again after a failure', () => {
    const image = { mediaType: 'image/png' as const, data: 'iVBORw0KGgo=' };
    const accepted: SessionAction = {
      type: 'send-accepted',
      ...ids,
      text: 'Make it bolder',
      request: { selection: {} as never, images: [image] },
    };
    const imagesAfter = (end: SessionEvent) =>
      session(run([opened, ...events([started]), accepted, ...events([end])])).turns[0]?.request
        ?.images;
    expect([
      imagesAfter({ type: 'done', ...ids, reason: 'completed', durationMs: 5 }),
      imagesAfter({
        type: 'error',
        ...ids,
        code: 'provider-failure',
        message: 'x',
        retryable: true,
      }),
    ]).toEqual([[], [image]]);
  });

  it('records open requests as cancelled when the turn ends or is cut off', () => {
    const done = run([
      opened,
      ...events([started]),
      request('p1'),
      ...events([{ type: 'done', ...ids, reason: 'interrupted', durationMs: 5 }]),
    ]);
    expect(statuses(done)).toEqual([['p1', 'cancelled']]);
    const closed = run([
      opened,
      ...events([started]),
      request('p1'),
      { type: 'session-closed', sessionId: RECORDED_SESSION },
    ]);
    expect(statuses(closed)).toEqual([['p1', 'cancelled']]);
  });

  it('has no deadline when the provider gave no timeout', () => {
    const state = run([
      opened,
      ...events([
        started,
        {
          type: 'permission-request',
          ...ids,
          requestId: 'p1',
          toolName: 'Bash',
          inputSummary: 'ls',
          projectPath: START.cwd,
        },
      ]),
    ]);
    expect(session(state).turns[0]?.blocks[0]).toMatchObject({ deadline: null, preview: null });
    // Without a receive time the request was replayed from a transcript: it cannot be answered.
    expect(session(state).turns[0]?.blocks[0]).toMatchObject({ live: false, status: 'open' });
  });
});
