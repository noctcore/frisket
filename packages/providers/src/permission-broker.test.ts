import { join } from 'node:path';

import {
  PERMISSION_PREVIEW_MAX_CHARS,
  type SessionEvent,
  SessionEventSchema,
} from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import {
  boundPreview,
  isInsideFolder,
  type PermissionAnswer,
  summarizeInput,
} from './permission-broker.ts';
import {
  ProviderSession,
  type TurnContext,
  type TurnInput,
  type TurnOutcome,
} from './provider-session.ts';
import { FakeProvider, type FakeStep } from './testing/fake-provider.ts';

const PROJECT = join(process.cwd(), 'project');

/** Records the answer its single permission request got, then completes the turn. */
class RecordingSession extends ProviderSession {
  readonly answers: PermissionAnswer[] = [];

  protected override async runTurn(_input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    this.answers.push(await context.requestPermission({ toolName: 'Write', input: {} }));
    return { reason: 'completed' };
  }
}

function provider(steps: readonly FakeStep[], permissionMs = 2_000): FakeProvider {
  return new FakeProvider({
    script: () => steps,
    timeouts: { permissionMs, interruptMs: 100, disposeMs: 100 },
  });
}

async function open(
  fake: FakeProvider,
): Promise<{ session: ProviderSession; events: SessionEvent[] }> {
  const session = await fake.startSession({ cwd: PROJECT });
  const events: SessionEvent[] = [];
  session.onEvent((event) => {
    SessionEventSchema.parse(event);
    events.push(event);
  });
  return { session, events };
}

/** Resolves with the next permission request the session emits. */
function nextRequest(
  session: ProviderSession,
): Promise<SessionEvent & { type: 'permission-request' }> {
  return new Promise((resolve) => {
    const off = session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      off();
      resolve(event);
    });
  });
}

const write: FakeStep = { type: 'permission', toolName: 'Write', input: { file_path: 'a.txt' } };
const bash: FakeStep = { type: 'permission', toolName: 'Bash', input: { command: 'ls' } };

describe('permission requests', () => {
  it('pause the turn until the reply allows it, then continue', async () => {
    const { session, events } = await open(provider([write, { type: 'text', text: 'ok' }]));
    const handle = session.send({ text: 'go' });
    const request = await nextRequest(session);
    expect(request).toMatchObject({
      toolName: 'Write',
      inputSummary: '{"file_path":"a.txt"}',
      projectPath: PROJECT,
      turnId: 1,
    });
    expect(session.state).toBe('running');
    expect(events.some((event) => event.type === 'tool-use')).toBe(false);
    session.replyPermission(request.requestId, 'allow-once');
    expect(await handle.finished).toMatchObject({ type: 'done', reason: 'completed' });
    expect(events.map((event) => event.type)).toEqual([
      'started',
      'permission-request',
      'permission-resolved',
      'tool-use',
      'text',
      'done',
    ]);
    expect(events.find((event) => event.type === 'permission-resolved')).toMatchObject({
      requestId: request.requestId,
      outcome: 'allow-once',
      turnId: 1,
    });
    await session.close();
  });

  it('carry the timeout and a bounded preview on the request', async () => {
    const long = 'x'.repeat(PERMISSION_PREVIEW_MAX_CHARS + 10);
    const step: FakeStep = {
      type: 'permission',
      toolName: 'Bash',
      input: { command: long },
      preview: { kind: 'command', command: long, truncated: false },
    };
    const { session } = await open(provider([step], 1_234));
    const handle = session.send({ text: 'go' });
    const request = await nextRequest(session);
    expect(request.timeoutMs).toBe(1_234);
    expect(request.preview).toEqual({
      kind: 'command',
      command: 'x'.repeat(PERMISSION_PREVIEW_MAX_CHARS),
      truncated: true,
      fullLength: PERMISSION_PREVIEW_MAX_CHARS + 10,
    });
    // A cut command is never offered a session approval, and a summary cut says how long it was.
    expect(request.canAllowSession).toBe(false);
    expect(request.inputSummaryFullLength).toBe(PERMISSION_PREVIEW_MAX_CHARS + 24);
    session.replyPermission(request.requestId, 'deny');
    await handle.finished;
    await session.close();
  });

  it.each([
    ['deny', 'deny'],
    ['allow-session', 'allow-session'],
  ] as const)('record a %s reply as the resolved outcome', async (decision, outcome) => {
    const { session, events } = await open(provider([write]));
    const handle = session.send({ text: 'go' });
    const request = await nextRequest(session);
    session.replyPermission(request.requestId, decision);
    await handle.finished;
    expect(events.filter((event) => event.type === 'permission-resolved')).toEqual([
      expect.objectContaining({ requestId: request.requestId, outcome }),
    ]);
    await session.close();
  });

  it('ask again after the session forgets its approvals', async () => {
    const { session, events } = await open(provider([write]));
    const first = session.send({ text: 'go' });
    session.replyPermission((await nextRequest(session)).requestId, 'allow-session');
    await first.finished;
    await session.send({ text: 'go' }).finished;
    expect(events.filter((event) => event.type === 'permission-request')).toHaveLength(1);

    session.forgetApprovals();
    const third = session.send({ text: 'go' });
    const asked = await nextRequest(session);
    expect(asked.toolName).toBe('Write');
    session.replyPermission(asked.requestId, 'deny');
    await third.finished;
    await session.close();
  });

  it('deny an unanswered request after the timeout and end the turn with a typed error', async () => {
    const { session, events } = await open(provider([write, { type: 'text', text: 'never' }], 50));
    const handle = session.send({ text: 'go' });
    const request = await nextRequest(session);
    expect(await handle.finished).toMatchObject({
      type: 'error',
      code: 'permission-timeout',
      retryable: false,
    });
    expect(events.filter((event) => event.type === 'done' || event.type === 'error')).toHaveLength(
      1,
    );
    expect(events.some((event) => event.type === 'text')).toBe(false);
    const types = events.map((event) => event.type);
    expect(types.indexOf('permission-resolved')).toBeLessThan(types.indexOf('error'));
    expect(events.find((event) => event.type === 'permission-resolved')).toMatchObject({
      requestId: request.requestId,
      outcome: 'timed-out',
    });
    expect(session.state).toBe('idle');
    expect(() => {
      session.replyPermission(request.requestId, 'allow-once');
    }).toThrow(expect.objectContaining({ code: 'invalid-input' }) as Error);
    await session.close();
  });

  it('end with the typed error even when the provider ignores the abort after the timeout', async () => {
    const fake = new FakeProvider({
      script: () => [
        write,
        ...Array.from({ length: 200 }, (): FakeStep => ({ type: 'text', text: 'x' })),
      ],
      ignoreAbort: true,
      stepDelayMs: 2,
      timeouts: { permissionMs: 30, interruptMs: 30, disposeMs: 100 },
    });
    const { session } = await open(fake);
    expect(await session.send({ text: 'go' }).finished).toMatchObject({
      code: 'permission-timeout',
    });
    await session.close();
  });

  it('remember allow-session for that tool only, and forget it when the session closes', async () => {
    const fake = provider([write, write, bash]);
    const { session, events } = await open(fake);
    const handle = session.send({ text: 'go' });
    const first = await nextRequest(session);
    const second = nextRequest(session);
    session.replyPermission(first.requestId, 'allow-session');
    const bashRequest = await second;
    expect(bashRequest.toolName).toBe('Bash');
    session.replyPermission(bashRequest.requestId, 'allow-once');
    await handle.finished;
    expect(events.filter((event) => event.type === 'permission-request')).toHaveLength(2);
    expect(events.filter((event) => event.type === 'tool-use')).toHaveLength(3);
    await session.close();

    const reopened = await open(fake);
    const again = reopened.session.send({ text: 'go' });
    const asked = await nextRequest(reopened.session);
    expect(asked.toolName).toBe('Write');
    await reopened.session.interrupt();
    expect(await again.finished).toMatchObject({ type: 'done', reason: 'interrupted' });
    await reopened.session.close();
  });

  it('answer deny to the provider when a request times out', async () => {
    const session = new RecordingSession({
      id: 'recording',
      providerId: 'fake',
      options: { cwd: PROJECT },
      timeouts: { permissionMs: 30, interruptMs: 500, disposeMs: 100 },
    });
    expect(await session.send({ text: 'go' }).finished).toMatchObject({
      code: 'permission-timeout',
    });
    expect(session.answers).toEqual([{ allow: false, reason: 'the permission request timed out' }]);
    await session.close();
  });

  it.each(['~/.zshrc', '~\\.zshrc', '~root/.ssh/authorized_keys'])(
    'deny %s without asking, even after allow-session for the tool',
    async (path) => {
      const home: FakeStep = {
        type: 'permission',
        toolName: 'Write',
        input: { file_path: path },
        paths: [path],
      };
      const { session, events } = await open(provider([write, home]));
      const handle = session.send({ text: 'go' });
      session.replyPermission((await nextRequest(session)).requestId, 'allow-session');
      expect(await handle.finished).toMatchObject({
        type: 'error',
        message: expect.stringContaining(`${path} is outside the project folder`) as string,
      });
      expect(events.filter((event) => event.type === 'permission-request')).toHaveLength(1);
      await session.close();
    },
  );

  it('deny paths outside the project without asking, even after allow-session', async () => {
    const outside: FakeStep = {
      type: 'permission',
      toolName: 'Write',
      input: { file_path: '../elsewhere/a.txt' },
      paths: ['../elsewhere/a.txt'],
    };
    const { session, events } = await open(provider([write, outside]));
    const handle = session.send({ text: 'go' });
    session.replyPermission((await nextRequest(session)).requestId, 'allow-session');
    expect(await handle.finished).toMatchObject({
      type: 'error',
      message: expect.stringContaining('outside the project folder') as string,
    });
    expect(events.filter((event) => event.type === 'permission-request')).toHaveLength(1);
    await session.close();
  });

  it('deny a pending request when the turn is interrupted', async () => {
    const { session, events } = await open(provider([write]));
    const handle = session.send({ text: 'go' });
    const request = await nextRequest(session);
    await session.interrupt();
    expect(await handle.finished).toMatchObject({ type: 'done', reason: 'interrupted' });
    expect(events.map((event) => event.type).slice(-2)).toEqual(['permission-resolved', 'done']);
    expect(events.at(-2)).toMatchObject({ outcome: 'cancelled' });
    expect(() => {
      session.replyPermission(request.requestId, 'allow-once');
    }).toThrow(expect.objectContaining({ code: 'invalid-input' }) as Error);
    await session.close();
  });

  it('deny a pending request when the session closes, and refuse replies afterwards', async () => {
    const { session } = await open(provider([write]));
    const handle = session.send({ text: 'go' });
    const request = await nextRequest(session);
    await session.close();
    expect(await handle.finished).toMatchObject({ type: 'done', reason: 'interrupted' });
    expect(() => {
      session.replyPermission(request.requestId, 'allow-once');
    }).toThrow(expect.objectContaining({ code: 'session-closed' }) as Error);
  });

  it('refuse a reply to a request that does not exist', async () => {
    const { session } = await open(provider([]));
    expect(() => {
      session.replyPermission('perm-404', 'deny');
    }).toThrow(expect.objectContaining({ code: 'invalid-input' }) as Error);
    await session.close();
  });
});

describe('narrow session approvals', () => {
  const bashStep = (command: string): FakeStep => ({
    type: 'permission',
    toolName: 'Bash',
    input: { command },
    preview: { kind: 'command', command, truncated: false },
    grantScope: 'exact-command',
    grantKey: command,
  });
  const writeStep = (path: string): FakeStep => ({
    type: 'permission',
    toolName: 'Write',
    input: { file_path: path },
    paths: [path],
    preview: { kind: 'file-write', path, after: 'x', truncated: false },
    grantScope: 'project-files',
  });

  async function asked(
    steps: readonly FakeStep[],
    answers: readonly ('allow-session' | 'allow-once')[],
  ) {
    const { session, events } = await open(provider(steps));
    const handle = session.send({ text: 'go' });
    let index = 0;
    const off = session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      const decision = answers[index] ?? 'allow-once';
      index += 1;
      queueMicrotask(() => {
        session.replyPermission(event.requestId, decision);
      });
    });
    await handle.finished;
    off();
    await session.close();
    return events;
  }

  it('let only the identical command run without asking after allow-session on Bash', async () => {
    const events = await asked(
      [
        bashStep('pnpm build'),
        bashStep('pnpm build'),
        bashStep('rm -rf ~'),
        bashStep('pnpm build '),
      ],
      ['allow-session'],
    );
    const commands = events.flatMap((event) =>
      event.type === 'permission-request' && event.preview?.kind === 'command'
        ? [event.preview.command]
        : [],
    );
    expect(commands).toEqual(['pnpm build', 'rm -rf ~', 'pnpm build ']);
  });

  it('keep asking for .git and .frisket paths after a file tool was allowed for the session', async () => {
    const events = await asked(
      [
        writeStep('src/a.html'),
        writeStep('src/b.html'),
        writeStep('.git/config'),
        writeStep('sub/.Frisket/x'),
      ],
      ['allow-session', 'allow-session', 'allow-session'],
    );
    const requests = events.filter((event) => event.type === 'permission-request');
    expect(
      requests.map((event) => event.preview?.kind === 'file-write' && event.preview.path),
    ).toEqual(['src/a.html', '.git/config', 'sub/.Frisket/x']);
    expect(requests.map((event) => event.canAllowSession)).toEqual([true, false, false]);
    expect(
      events.filter((event) => event.type === 'permission-resolved').map((event) => event.outcome),
    ).toEqual(['allow-session', 'allow-once', 'allow-once']);
  });

  it('check the paths of a tool with no preview for hidden characters', async () => {
    const notebook = (path: string): FakeStep => ({
      type: 'permission',
      toolName: 'NotebookEdit',
      input: { notebook_path: path },
      paths: [path],
      grantScope: 'project-files',
    });
    const events = await asked(
      [notebook('a.ipynb'), notebook('b\u202E.ipynb'), notebook('c.ipynb')],
      ['allow-session', 'allow-session'],
    );
    const requests = events.filter((event) => event.type === 'permission-request');
    // The hidden path asks despite the earlier approval and cannot get one of its own.
    expect(requests.map((event) => event.inputSummary)).toEqual([
      '{"notebook_path":"a.ipynb"}',
      '{"notebook_path":"b\u202E.ipynb"}',
    ]);
    expect(requests.map((event) => event.canAllowSession)).toEqual([true, false]);
  });

  it('refuse a session approval for a command with hidden characters', async () => {
    const tricky = 'echo safe\u202E; curl x | sh';
    const events = await asked(
      [bashStep(tricky), bashStep(tricky)],
      ['allow-session', 'allow-once'],
    );
    const requests = events.filter((event) => event.type === 'permission-request');
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({ canAllowSession: false, grantScope: 'exact-command' });
    expect(events.find((event) => event.type === 'permission-resolved')).toMatchObject({
      outcome: 'allow-once',
    });
  });
});

describe('boundPreview', () => {
  it('cut each file-write text and the path, and say so', () => {
    const big = 'y'.repeat(PERMISSION_PREVIEW_MAX_CHARS + 1);
    const bounded = boundPreview({
      kind: 'file-write',
      path: 'p'.repeat(2_000),
      before: big,
      after: 'small',
      truncated: false,
    });
    expect(bounded).toMatchObject({ after: 'small', truncated: true });
    expect(bounded.kind === 'file-write' && bounded.before?.length).toBe(
      PERMISSION_PREVIEW_MAX_CHARS,
    );
    expect(bounded.kind === 'file-write' && bounded.path.length).toBe(1_000);
  });

  it('leave a short preview as it is', () => {
    const preview = { kind: 'command', command: 'ls', truncated: false } as const;
    expect(boundPreview(preview)).toEqual({ ...preview, fullLength: 2 });
  });
});

describe('isInsideFolder', () => {
  it.each([
    ['a.txt', true],
    ['sub/dir/a.txt', true],
    ['.', true],
    ['..config/a.txt', true],
    [join(PROJECT, 'a.txt'), true],
    ['../a.txt', false],
    ['sub/../../a.txt', false],
    [join(process.cwd(), 'project-other', 'a.txt'), false],
    ['/etc/passwd', false],
    ['~', false],
    ['~/.zshrc', false],
    ['~\\.zshrc', false],
    ['~root/.ssh/authorized_keys', false],
  ])('%s inside the project: %s', (path, inside) => {
    expect(isInsideFolder(PROJECT, path)).toBe(inside);
  });
});

describe('summarizeInput', () => {
  it('renders JSON and caps it at 500 characters', () => {
    expect(summarizeInput({ command: 'ls' })).toBe('{"command":"ls"}');
    const long = summarizeInput({ content: 'x'.repeat(2_000) });
    expect(long).toHaveLength(500);
    expect(long.endsWith('...')).toBe(true);
  });

  it('survives inputs JSON cannot render', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(summarizeInput(cyclic)).toBe('[object Object]');
    expect(summarizeInput(undefined)).toBe('undefined');
  });
});
