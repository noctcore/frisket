import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import type { SessionEvent } from '@frisket/contracts';
import { afterEach, describe, expect, it } from 'vitest';

import { isProcessAlive, waitForExit } from '../testing/processes.ts';
import { ClaudeProvider, type ClaudeProviderDeps } from './claude-provider.ts';
import {
  actionOf,
  ClaudeSession,
  grantOf,
  type QueryFn,
  toolEdits,
  toolPaths,
  toolPreview,
} from './claude-session.ts';
import type { Options, PermissionResult, SDKMessage } from './sdk.ts';

const SDK_SESSION = 'sdk-session-1';

/** Builds SDK messages with only the fields the mapper reads, cast to the SDK's union. */
const sdk = {
  init: (): SDKMessage => ({ type: 'system', subtype: 'init', session_id: SDK_SESSION }) as never,
  delta: (text: string): SDKMessage =>
    ({
      type: 'stream_event',
      session_id: SDK_SESSION,
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
    }) as never,
  assistant: (content: unknown[], error?: string): SDKMessage =>
    ({
      type: 'assistant',
      session_id: SDK_SESSION,
      message: { content },
      ...(error === undefined ? {} : { error }),
    }) as never,
  toolResult: (toolUseId: string, toolResult?: unknown): SDKMessage =>
    ({
      type: 'user',
      session_id: SDK_SESSION,
      message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'ok' }] },
      tool_use_result: toolResult,
    }) as never,
  success: (result: string): SDKMessage =>
    ({
      type: 'result',
      subtype: 'success',
      is_error: false,
      result,
      session_id: SDK_SESSION,
      total_cost_usd: 0.01,
      usage: {
        input_tokens: 3,
        output_tokens: 5,
        cache_read_input_tokens: 1,
        cache_creation_input_tokens: 2,
      },
    }) as never,
  failure: (errors: string[]): SDKMessage =>
    ({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors,
      session_id: SDK_SESSION,
      total_cost_usd: 0,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    }) as never,
};

function scriptedQuery(turns: SDKMessage[][]): { query: QueryFn; calls: Options[] } {
  const calls: Options[] = [];
  const query = ((params: { prompt: unknown; options?: Options }) => {
    calls.push(params.options ?? {});
    const messages = turns[calls.length - 1] ?? [];
    return (async function* () {
      for (const message of messages) {
        await Promise.resolve();
        yield message;
      }
    })();
  }) as unknown as QueryFn;
  return { query, calls };
}

const readyRunner: ClaudeProviderDeps['runner'] = (_program, args) =>
  Promise.resolve({
    exitCode: 0,
    stdout: args[0] === '--version' ? '2.1.334' : '{"loggedIn":true}',
    stderr: '',
  });

async function runTurns(turns: SDKMessage[][], prompts: string[], deps: ClaudeProviderDeps = {}) {
  const scripted = scriptedQuery(turns);
  const provider = new ClaudeProvider({
    query: scripted.query,
    locate: () => '/bin/claude',
    runner: (_program, args) =>
      Promise.resolve({
        exitCode: 0,
        stdout: args[0] === '--version' ? '2.1.334' : '{"loggedIn":true}',
        stderr: '',
      }),
    env: { PATH: '/bin', SOME_TOKEN: 'dropped' },
    ...deps,
  });
  const session = await provider.startSession({ cwd: '/work', model: 'sonnet' });
  const events: SessionEvent[] = [];
  session.onEvent((event) => events.push(event));
  for (const text of prompts) await session.send({ text }).finished;
  await session.close();
  return { events, calls: scripted.calls };
}

/** A child that survives SIGTERM and keeps its pid alive until SIGKILL. */
const TRAP_SIGTERM = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";

/** The parts of a spawned CLI child the tests use. */
type ChildLike = Pick<ChildProcess, 'pid' | 'kill' | 'killed' | 'exitCode' | 'signalCode'>;

/**
 * A query whose CLI child ignores the abort: it starts a real child that traps SIGTERM through the
 * session's spawn hook and yields nothing. Its `close()` only ends the stream (the generator
 * finishes in microtasks, like the SDK's) and does not touch the child: the SDK signals the child
 * only after a grace period, on timers that do not outlive the process.
 */
function abortIgnoringQuery(children: ChildLike[]): QueryFn {
  return ((params: { options?: Options }) => {
    const spawnCli = params.options?.spawnClaudeCodeProcess;
    if (spawnCli === undefined) throw new Error('the session did not set spawnClaudeCodeProcess');
    const child = spawnCli({
      command: process.execPath,
      args: ['-e', TRAP_SIGTERM],
      env: {},
      signal: new AbortController().signal,
    });
    children.push(child as ChildLike);
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stream = (async function* () {
      yield sdk.init();
      await released;
    })();
    return Object.assign(stream, {
      close: () => {
        release();
      },
    });
  }) as unknown as QueryFn;
}

describe('ClaudeSession', () => {
  const spawned: ChildLike[] = [];

  afterEach(() => {
    for (const child of spawned.splice(0)) if (child.exitCode === null) child.kill('SIGKILL');
  });

  it('routes canUseTool through the permission broker and denies paths outside the project', async () => {
    const answers: (PermissionResult | null)[] = [];
    const calls: Options[] = [];
    const query = ((params: { options?: Options }) => {
      const options = params.options ?? {};
      calls.push(options);
      return (async function* () {
        yield sdk.init();
        const ask = options.canUseTool;
        if (ask === undefined) throw new Error('canUseTool is not set');
        const call = { signal: new AbortController().signal, toolUseID: 't', requestId: 'q' };
        answers.push(await ask('Write', { file_path: '/elsewhere/a.txt' }, call));
        answers.push(
          await ask('Bash', { command: 'cat x' }, { ...call, blockedPath: '/etc/passwd' }),
        );
        answers.push(await ask('Write', { file_path: 'index.html' }, call));
        yield sdk.success('done');
      })();
    }) as unknown as QueryFn;
    const session = new ClaudeSession({
      id: 'perm-claude',
      providerId: 'claude',
      options: { cwd: '/work', permissionMode: 'always-ask' },
      launch: { path: '/bin/claude', runtime: null },
      query,
      env: {},
    });
    const events: SessionEvent[] = [];
    session.onEvent((event) => {
      events.push(event);
      if (event.type === 'permission-request')
        session.replyPermission(event.requestId, 'allow-once');
    });
    expect(await session.send({ text: 'go' }).finished).toMatchObject({ type: 'done' });
    await session.close();
    expect(calls[0]?.additionalDirectories).toEqual([]);
    expect(answers).toEqual([
      { behavior: 'deny', message: '/elsewhere/a.txt is outside the project folder' },
      { behavior: 'deny', message: '/etc/passwd is outside the project folder' },
      { behavior: 'allow', updatedInput: { file_path: 'index.html' } },
    ]);
    const requests = events.filter((event) => event.type === 'permission-request');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ toolName: 'Write', projectPath: '/work' });
  });

  it('applies a mode change to the next tool call of a running turn', async () => {
    const answers: (PermissionResult | null)[] = [];
    const holder: { session: ClaudeSession | null } = { session: null };
    const query = ((params: { options?: Options }) => {
      const options = params.options ?? {};
      return (async function* () {
        yield sdk.init();
        const ask = options.canUseTool;
        const running = holder.session;
        if (ask === undefined || running === null) throw new Error('canUseTool is not set');
        const call = { signal: new AbortController().signal, toolUseID: 't', requestId: 'q' };
        // ask-before-shell: the edit runs unasked, the command asks (and is allowed below).
        answers.push(await ask('Write', { file_path: 'app/src/a.tsx', content: 'b' }, call));
        answers.push(await ask('Bash', { command: 'pnpm build' }, call));
        running.setPermissionMode('dont-ask');
        // dont-ask: a command and a path outside the project run unasked.
        answers.push(await ask('Bash', { command: 'pnpm build' }, call));
        answers.push(await ask('Read', { file_path: '/elsewhere/b.txt' }, call));
        yield sdk.success('done');
      })();
    }) as unknown as QueryFn;
    const session = new ClaudeSession({
      id: 'mode-claude',
      providerId: 'claude',
      options: { cwd: '/work' },
      launch: { path: '/bin/claude', runtime: null },
      query,
      env: {},
    });
    holder.session = session;
    const asked: string[] = [];
    session.onEvent((event) => {
      if (event.type !== 'permission-request') return;
      asked.push(event.toolName);
      session.replyPermission(event.requestId, 'allow-once');
    });
    expect(session.permissionMode).toBe('ask-before-shell');
    expect(await session.send({ text: 'go' }).finished).toMatchObject({ type: 'done' });
    await session.close();
    expect(asked).toEqual(['Bash']);
    expect(answers.map((answer) => answer?.behavior)).toEqual(['allow', 'allow', 'allow', 'allow']);
  });

  it('runs each turn on the model it started with, also on the retry of a failed resume', async () => {
    const holder: { session: ClaudeSession | null } = { session: null };
    const models: (string | undefined)[] = [];
    const query = ((params: { options?: Options }) => {
      models.push(params.options?.model);
      const attempt = models.length;
      return (async function* () {
        await Promise.resolve();
        if (attempt === 1) {
          // Switched while the first turn runs: its first query was built already, and the
          // retry after the missing session must not pick the new model up either.
          holder.session?.setModel('opus');
          throw new Error('No conversation found with session ID: old');
        }
        yield sdk.init();
        yield sdk.success('done');
      })();
    }) as unknown as QueryFn;
    const session = new ClaudeSession({
      id: 'model-claude',
      providerId: 'claude',
      options: { cwd: '/work', model: 'sonnet', resumeSessionId: 'old' },
      launch: { path: '/bin/claude', runtime: null },
      query,
      env: {},
      canSwitchModel: true,
    });
    holder.session = session;
    const started: (string | undefined)[] = [];
    session.onEvent((event) => {
      if (event.type === 'started') started.push(event.model);
    });
    await session.send({ text: 'one' }).finished;
    await session.send({ text: 'two' }).finished;
    await session.close();
    expect(models).toEqual(['sonnet', 'sonnet', 'opus']);
    expect(started).toEqual(['sonnet', 'opus']);
  });

  it('keeps the turn model when a failed resume starts the conversation again', async () => {
    const holder: { session: ClaudeSession | null } = { session: null };
    const models: (string | undefined)[] = [];
    const query = ((params: { options?: Options }) => {
      models.push(params.options?.model);
      const retry = models.length === 2;
      return (async function* () {
        await Promise.resolve();
        if (models.length === 1) {
          holder.session?.setModel('haiku');
          throw new Error('No conversation found with session ID: old');
        }
        yield sdk.init();
        yield sdk.success(retry ? 'fresh' : 'done');
      })();
    }) as unknown as QueryFn;
    const session = new ClaudeSession({
      id: 'resume-model',
      providerId: 'claude',
      options: { cwd: '/work', model: 'sonnet', resumeSessionId: 'old' },
      launch: { path: '/bin/claude', runtime: null },
      query,
      env: {},
      canSwitchModel: true,
    });
    holder.session = session;
    // Changed before the turn starts: the turn runs on it, and not on the model the session began with.
    session.setModel('opus');
    await session.send({ text: 'one' }).finished;
    await session.close();
    expect(models).toEqual(['opus', 'opus']);
  });

  it('takes a model change because the provider declares switchModel', async () => {
    const provider = new ClaudeProvider({
      query: scriptedQuery([]).query,
      locate: () => '/bin/claude',
      runner: readyRunner,
      env: { PATH: '/bin' },
    });
    expect(provider.capabilities().switchModel).toBe(true);
    const session = await provider.startSession({ cwd: '/work', model: 'sonnet' });
    session.setModel('opus');
    expect(session.model).toBe('opus');
    await session.close();
  });

  it('hands the broker the replacements of Edit and MultiEdit in order', () => {
    expect(toolEdits('Edit', { old_string: 'a', new_string: 'b', replace_all: true })).toEqual([
      { before: 'a', after: 'b', all: true },
    ]);
    expect(
      toolEdits('MultiEdit', {
        edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c' }, 'x'],
      }),
    ).toEqual([
      { before: 'a', after: 'b', all: false },
      { before: '', after: '', all: false },
      { before: '', after: '', all: false },
    ]);
    expect(toolEdits('Write', { content: 'x' })).toBeUndefined();
  });

  it('tells the broker what each tool does', () => {
    expect(
      [
        'Bash',
        'Write',
        'Edit',
        'MultiEdit',
        'NotebookEdit',
        'Read',
        'Glob',
        'Grep',
        'WebFetch',
        'mcp__x__y',
      ].map(actionOf),
    ).toEqual([
      'run-command',
      'edit-file',
      'edit-file',
      'edit-file',
      'edit-file',
      'read-file',
      'read-file',
      'read-file',
      'other',
      'other',
    ]);
  });

  it('reads the paths a file tool names', () => {
    expect(toolPaths({ file_path: 'a', path: 'b', notebook_path: 'c', other: 'd' })).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(toolPaths({ file_path: '', path: 3 })).toEqual([]);
  });

  it('previews the command of Bash and the text of the file tools', () => {
    expect(toolPreview('Bash', { command: 'pnpm build' })).toEqual({
      kind: 'command',
      command: 'pnpm build',
      truncated: false,
    });
    expect(toolPreview('Write', { file_path: 'a.html', content: '<p>' })).toEqual({
      kind: 'file-write',
      path: 'a.html',
      after: '<p>',
      truncated: false,
    });
    expect(
      toolPreview('Edit', { file_path: 'a.html', old_string: 'old', new_string: 'new' }),
    ).toMatchObject({ kind: 'file-write', before: 'old', after: 'new' });
    expect(
      toolPreview('MultiEdit', {
        file_path: 'a.html',
        edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }, 'junk'],
      }),
    ).toMatchObject({ before: 'a\n...\nc', after: 'b\n...\nd' });
    expect(toolPreview('MultiEdit', { file_path: 'a', edits: [] })).toBeUndefined();
    expect(toolPreview('Bash', { command: 3 })).toBeUndefined();
    expect(toolPreview('Read', { file_path: 'a' })).toBeUndefined();
  });

  it('flags background commands and every-occurrence edits', () => {
    expect(toolPreview('Bash', { command: 'pnpm dev', run_in_background: true })).toMatchObject({
      background: true,
    });
    expect(
      toolPreview('Edit', { file_path: 'a', old_string: 'x', new_string: 'y', replace_all: true }),
    ).toMatchObject({ replaceAll: true });
    expect(
      toolPreview('MultiEdit', {
        file_path: 'a',
        edits: [{ old_string: 'x', new_string: 'y', replace_all: true }],
      }),
    ).toMatchObject({ replaceAll: true });
  });

  it('scopes session approvals per tool', () => {
    expect(grantOf('Bash', { command: 'ls -la' })).toEqual({
      grantScope: 'exact-command',
      grantKey: 'ls -la',
    });
    expect(grantOf('Bash', { command: 'ls -la', run_in_background: true }).grantKey).not.toBe(
      'ls -la',
    );
    expect(grantOf('Write', {})).toEqual({ grantScope: 'project-files' });
    expect(grantOf('NotebookEdit', {})).toEqual({ grantScope: 'project-files' });
    expect(grantOf('WebFetch', {})).toEqual({ grantScope: 'tool' });
  });

  it('kills the CLI child and ends with one interrupt-timeout error when it ignores the abort', async () => {
    const session = new ClaudeSession({
      id: 'stuck-claude',
      providerId: 'claude',
      options: { cwd: process.cwd() },
      launch: { path: '/bin/claude', runtime: null },
      query: abortIgnoringQuery(spawned),
      env: {},
      timeouts: { interruptMs: 100, disposeMs: 500 },
    });
    const events: SessionEvent[] = [];
    session.onEvent((event) => events.push(event));
    const handle = session.send({ text: 'go' });
    await expect.poll(() => spawned.length).toBe(1);
    const pid = spawned[0]?.pid;
    if (pid === undefined) throw new Error('the fake CLI did not start');
    expect(isProcessAlive(pid)).toBe(true);

    await session.interrupt();
    expect(await handle.finished).toMatchObject({ type: 'error', code: 'interrupt-timeout' });
    // The session reports idle only once the child is gone, so nothing is waited for here.
    expect(isProcessAlive(pid)).toBe(false);
    expect(session.state).toBe('idle');

    const closeStarted = performance.now();
    await session.close();
    expect(performance.now() - closeStarted).toBeLessThan(500);
    expect(events.map((event) => event.type)).toEqual(['started', 'error']);
  });

  it('keeps the session busy until the killed CLI child has exited, so no new turn overlaps it', async () => {
    const session = new ClaudeSession({
      id: 'overlap-claude',
      providerId: 'claude',
      options: { cwd: process.cwd() },
      launch: { path: '/bin/claude', runtime: null },
      query: abortIgnoringQuery(spawned),
      env: {},
      timeouts: { interruptMs: 100, disposeMs: 500 },
    });
    const handle = session.send({ text: 'go' });
    await expect.poll(() => spawned.length).toBe(1);
    const pid = spawned[0]?.pid;
    if (pid === undefined) throw new Error('the fake CLI did not start');

    // What the session looks like at the moment its child is killed: the old turn is still
    // current, so a second turn is refused until the child has really exited.
    const child = spawned[0];
    if (child === undefined) throw new Error('the fake CLI did not start');
    const kill = child.kill.bind(child);
    const seen: { state?: string; refusal?: string } = {};
    child.kill = (signal) => {
      seen.state = session.state;
      try {
        session.send({ text: 'again' });
      } catch (error) {
        seen.refusal = (error as { code?: string }).code ?? 'none';
      }
      return kill(signal);
    };
    // At the terminal event the child must already have exited (a zombie would still answer
    // signal 0) and the session must take a turn again.
    let atTerminal: { exited: boolean; state: string } | null = null;
    session.onEvent((event) => {
      if (event.type !== 'error' && event.type !== 'done') return;
      atTerminal = {
        exited: child.exitCode !== null || child.signalCode !== null,
        state: session.state,
      };
    });
    await session.interrupt();
    await handle.finished;
    expect(seen).toEqual({ state: 'running', refusal: 'session-busy' });
    expect(atTerminal).toEqual({ exited: true, state: 'idle' });
    expect(isProcessAlive(pid)).toBe(false);
    await session.close();
  });

  /**
   * A resumed session whose CLI, started through the session's own spawn, prints `stderr` and
   * exits 1; the SDK's exit error then carries only the exit code. A second query (the fresh
   * conversation) succeeds.
   */
  async function resumeAgainstFailingCli(stderr: string) {
    const calls: Options[] = [];
    const query = ((params: { options?: Options }) => {
      const options = params.options ?? {};
      calls.push(options);
      if (calls.length > 1) {
        return (async function* () {
          await Promise.resolve();
          yield sdk.init();
          yield sdk.success('fresh');
        })();
      }
      const spawnCli = options.spawnClaudeCodeProcess;
      if (spawnCli === undefined) throw new Error('spawnClaudeCodeProcess is not set');
      // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
      const child: ChildProcess = spawnCli({
        command: process.execPath,
        args: ['-e', `console.error(${JSON.stringify(stderr)}); process.exit(1);`],
        env: {},
        signal: new AbortController().signal,
      }) as ChildProcess;
      spawned.push(child);
      return (async function* () {
        await new Promise((resolve) => child.once('exit', resolve));
        yield sdk.init();
        throw new Error('Claude Code process exited with code 1');
      })();
    }) as unknown as QueryFn;
    const session = new ClaudeSession({
      id: 'resume-stderr',
      providerId: 'claude',
      options: { cwd: process.cwd(), resumeSessionId: 'abc' },
      launch: { path: '/bin/claude', runtime: null },
      query,
      env: {},
    });
    const events: SessionEvent[] = [];
    session.onEvent((event) => events.push(event));
    const terminal = await session.send({ text: 'hi' }).finished;
    await session.close();
    return { calls, events, terminal };
  }

  it('falls back once to a fresh conversation when the missing session is only on stderr', async () => {
    const { calls, events, terminal } = await resumeAgainstFailingCli(
      'No conversation found with session ID: abc',
    );
    expect(terminal).toMatchObject({ type: 'done', reason: 'completed' });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.resume).toBe('abc');
    expect(calls[1]?.resume).toBeUndefined();
    const notices = events.filter(
      (event) => event.type === 'text' && event.text.includes('new one'),
    );
    expect(notices).toHaveLength(1);
  });

  it('does not fall back when the CLI fails for another reason, such as a bad key', async () => {
    const { calls, terminal } = await resumeAgainstFailingCli('Invalid API key');
    expect(terminal).toMatchObject({ type: 'error', code: 'provider-failure' });
    expect((terminal as { message: string }).message).toContain('Invalid API key');
    expect(calls).toHaveLength(1);
  });

  it('adds the redacted end of the CLI stderr to the exit error', async () => {
    const query = ((params: { options?: Options }) => {
      const spawnCli = params.options?.spawnClaudeCodeProcess;
      if (spawnCli === undefined) throw new Error('spawnClaudeCodeProcess is not set');
      const child = spawnCli({
        command: process.execPath,
        args: [
          '-e',
          "console.error('unknown option --bogus'); console.error('api_key=sk-ant-abc123 Bearer tok.en'); process.exit(1);",
        ],
        env: {},
        signal: new AbortController().signal,
      });
      return (async function* () {
        await new Promise((resolve) => {
          child.once('exit', resolve);
        });
        yield sdk.init();
        throw new Error('Claude Code process exited with code 1');
      })();
    }) as unknown as QueryFn;
    const session = new ClaudeSession({
      id: 'stderr-claude',
      providerId: 'claude',
      options: { cwd: process.cwd() },
      launch: { path: '/bin/claude', runtime: null },
      query,
      env: {},
    });
    const terminal = await session.send({ text: 'go' }).finished;
    expect(terminal).toMatchObject({ type: 'error', code: 'provider-failure' });
    const message = (terminal as { message: string }).message;
    expect(message).toContain('exited with code 1');
    expect(message).toContain('unknown option --bogus');
    expect(message).not.toContain('abc123');
    expect(message).not.toContain('tok.en');
    await session.close();
  });

  /**
   * A session whose query starts the given CLI children, runs `plan` against them and then fails
   * as the SDK does. Children write on stdin cues from the plan, never on timers, so a slow
   * process start cannot change the order of events.
   */
  function failingSession(
    scripts: readonly string[],
    plan: (kids: ChildProcess[]) => Promise<void>,
  ): ClaudeSession {
    const query = ((params: { options?: Options }) => {
      const spawnCli = params.options?.spawnClaudeCodeProcess;
      if (spawnCli === undefined) throw new Error('spawnClaudeCodeProcess is not set');
      const kids = scripts.map((script) => {
        // The session's spawn hook hands back the real ChildProcess it started.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
        const child: ChildProcess = spawnCli({
          command: process.execPath,
          args: ['-e', script],
          env: {},
          signal: new AbortController().signal,
        }) as ChildProcess;
        spawned.push(child);
        return child;
      });
      return (async function* () {
        await plan(kids);
        yield sdk.init();
        throw new Error('Claude Code process exited with code 1');
      })();
    }) as unknown as QueryFn;
    return new ClaudeSession({
      id: 'stderr-order',
      providerId: 'claude',
      options: { cwd: process.cwd() },
      launch: { path: '/bin/claude', runtime: null },
      query,
      env: {},
    });
  }

  const wait = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  const exited = (child: ChildProcess): Promise<unknown> =>
    new Promise((resolve) => child.once('exit', resolve));
  const WRITE_ON_CUE =
    "process.stdin.once('data', () => { console.error('%MSG%'); process.exit(1); });";

  it('waits for the end of stderr from the moment the turn fails, not from the spawn', async () => {
    // The SDK reports the failure well after the 500 ms bound of a wait that began at the spawn.
    // On the cue the CLI writes `first` at once and its last words 150 ms later, after the turn
    // already failed, so only a wait that starts at the failure and lasts a while sees them.
    const session = failingSession(
      [
        "process.stdin.once('data', () => { console.error('first'); setTimeout(() => { console.error('late last words'); process.exit(1); }, 150); });",
      ],
      async (kids) => {
        await wait(700);
        kids[0]?.stdin?.write('go');
      },
    );
    const terminal = await session.send({ text: 'go' }).finished;
    expect((terminal as { message: string }).message).toContain('late last words');
    await session.close();
  });

  it('keeps stderr per child, so a late write of an older child does not mix in', async () => {
    const session = failingSession(
      [
        WRITE_ON_CUE.replace('%MSG%', 'OLD child noise').replace(
          'process.exit(1)',
          'setInterval(() => {}, 1000)',
        ),
        "console.error('NEW child failure'); process.exit(1)",
      ],
      async (kids) => {
        const [older, newer] = kids;
        if (older === undefined || newer === undefined) return;
        await exited(newer);
        older.stdin?.write('go');
        await wait(300);
      },
    );
    const terminal = await session.send({ text: 'go' }).finished;
    const message = (terminal as { message: string }).message;
    expect(message).toContain('NEW child failure');
    expect(message).not.toContain('OLD child noise');
    await session.close();
  });

  // A child that traps SIGTERM only makes sense where signals exist.
  it.skipIf(process.platform === 'win32')(
    'leaves no CLI child behind when the process exits inside the grace window',
    async () => {
      const host = spawn(
        process.execPath,
        [fileURLToPath(new URL('./exit-fixture.ts', import.meta.url))],
        { stdio: ['ignore', 'pipe', 'inherit'] },
      );
      let out = '';
      host.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString();
      });
      const exited = new Promise<void>((resolve) =>
        host.once('exit', () => {
          resolve();
        }),
      );
      const bound = setTimeout(() => host.kill('SIGKILL'), 10_000);
      await exited;
      clearTimeout(bound);
      const pid = Number(/pid (\d+)/.exec(out)?.[1]);
      expect(pid).toBeGreaterThan(0);
      try {
        expect(await waitForExit(pid, 2_000)).toBe(true);
      } finally {
        if (isProcessAlive(pid)) process.kill(pid, 'SIGKILL');
      }
    },
    15_000,
  );

  it('maps a streamed turn with a file write into session events', async () => {
    const { events } = await runTurns(
      [
        [
          sdk.init(),
          sdk.delta('Hel'),
          sdk.delta('lo'),
          sdk.assistant([{ type: 'text', text: 'Hello' }]),
          sdk.assistant([
            { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: 'index.html' } },
          ]),
          sdk.toolResult('t1', { type: 'create' }),
          sdk.success('Hello'),
        ],
      ],
      ['make a page'],
    );
    expect(events.map((event) => event.type)).toEqual([
      'started',
      'text',
      'text',
      'tool-use',
      'tool-result',
      'file-edit',
      'usage',
      'done',
    ]);
    expect(events.find((event) => event.type === 'file-edit')).toMatchObject({
      path: 'index.html',
      operation: 'create',
    });
    expect(events.find((event) => event.type === 'usage')).toMatchObject({
      inputTokens: 3,
      cacheWriteTokens: 2,
      costUsd: 0.01,
    });
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'completed', result: 'Hello' });
  });

  it('sends images before the text in one user message and keeps the input open until the result', async () => {
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const seen: { prompts: unknown[]; first?: unknown; closedBeforeResult?: boolean } = {
      prompts: [],
    };
    const query = ((params: { prompt: unknown }) => {
      seen.prompts.push(params.prompt);
      if (typeof params.prompt === 'string') {
        return (async function* () {
          await Promise.resolve();
          yield sdk.success('plain');
        })();
      }
      const input = (params.prompt as AsyncIterable<unknown>)[Symbol.asyncIterator]();
      return (async function* () {
        let closed = false;
        seen.first = (await input.next()).value;
        const rest = input.next().then((step) => {
          closed = step.done === true;
        });
        yield sdk.init();
        await new Promise((resolve) => setTimeout(resolve, 5));
        seen.closedBeforeResult = closed;
        yield sdk.success('done');
        await rest;
      })();
    }) as unknown as QueryFn;
    const provider = new ClaudeProvider({
      query,
      locate: () => '/bin/claude',
      runner: readyRunner,
      env: { PATH: '/bin' },
    });
    const session = await provider.startSession({ cwd: '/work' });
    const ended: SessionEvent[] = [];
    session.onEvent((event) => ended.push(event));
    await session.send({
      text: 'Make this bolder',
      images: [{ mediaType: 'image/png', data: png }],
    }).finished;
    await session.send({ text: 'no image' }).finished;
    await session.close();
    expect(seen.first).toEqual({
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } },
          { type: 'text', text: 'Make this bolder' },
        ],
      },
    });
    expect(seen.closedBeforeResult).toBe(false);
    expect(seen.prompts[1]).toBe('no image');
    expect(ended.filter((event) => event.type === 'done')).toHaveLength(2);
    expect(provider.capabilities().images).toBe(true);
  });

  it('falls back to the assistant text when nothing streamed', async () => {
    const { events } = await runTurns(
      [[sdk.assistant([{ type: 'text', text: 'whole reply' }]), sdk.success('whole reply')]],
      ['hi'],
    );
    expect(events.filter((event) => event.type === 'text')).toHaveLength(1);
  });

  it('resumes the SDK session on the next turn and passes isolated options', async () => {
    const { calls } = await runTurns(
      [[sdk.init(), sdk.success('one')], [sdk.success('two')]],
      ['first', 'second'],
    );
    expect(calls[0]).toMatchObject({
      cwd: '/work',
      model: 'sonnet',
      pathToClaudeCodeExecutable: '/bin/claude',
      settingSources: [],
      includePartialMessages: true,
    });
    expect(calls[0]?.resume).toBeUndefined();
    expect(calls[0]?.env).toEqual({ PATH: '/bin' });
    expect(calls[1]?.resume).toBe(SDK_SESSION);
  });

  it('ends a failed turn with a typed error after reporting usage', async () => {
    const { events } = await runTurns(
      [[sdk.assistant([], 'authentication_failed'), sdk.failure(['Invalid login'])]],
      ['hi'],
    );
    expect(events.map((event) => event.type)).toEqual(['started', 'usage', 'error']);
    expect(events.at(-1)).toMatchObject({ code: 'not-authenticated', message: 'Invalid login' });
  });

  it('errors when the stream ends without a result', async () => {
    const { events } = await runTurns([[sdk.init()]], ['hi']);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'provider-failure' });
  });

  it('runs the cli.js behind a Windows npm shim with node', async () => {
    const { calls } = await runTurns([[sdk.success('ok')]], ['hi'], {
      locate: () => 'C:\\npm\\claude.cmd',
      resolveLaunch: () => ({ path: 'C:\\npm\\node_modules\\cli.js', runtime: 'node' }),
    });
    expect(calls[0]).toMatchObject({
      pathToClaudeCodeExecutable: 'C:\\npm\\node_modules\\cli.js',
      executable: 'node',
    });
  });

  it('refuses to start a session on a shim it cannot resolve', async () => {
    const provider = new ClaudeProvider({
      locate: () => 'C:\\npm\\claude.cmd',
      runner: readyRunner,
      resolveLaunch: () => null,
      env: {},
    });
    await expect(provider.startSession({ cwd: '/work' })).rejects.toMatchObject({
      code: 'unsupported',
    });
  });

  it('keeps API credentials away from the CLI by default, in sessions and in detection', async () => {
    const seen: (NodeJS.ProcessEnv | undefined)[] = [];
    const { calls } = await runTurns([[sdk.success('ok')]], ['hi'], {
      env: { PATH: '/bin', ANTHROPIC_API_KEY: 'key', ANTHROPIC_AUTH_TOKEN: 'token' },
      runner: (program, args, options) => {
        seen.push(options?.env);
        return readyRunner(program, args, options);
      },
    });
    expect(calls[0]?.env).toEqual({ PATH: '/bin' });
    expect(seen).toHaveLength(2);
    for (const env of seen) expect(env).toEqual({ PATH: '/bin' });
  });

  it('passes API credentials through only with the explicit opt-in', async () => {
    const { calls } = await runTurns([[sdk.success('ok')]], ['hi'], {
      env: { PATH: '/bin', ANTHROPIC_API_KEY: 'key', FRISKET_ALLOW_API_KEY: '1' },
    });
    expect(calls[0]?.env).toMatchObject({ ANTHROPIC_API_KEY: 'key' });
  });

  it('resumes after a first turn that was cut off before its result', async () => {
    const calls: Options[] = [];
    const query = ((params: { prompt: unknown; options?: Options }) => {
      calls.push(params.options ?? {});
      const first = calls.length === 1;
      return (async function* () {
        await Promise.resolve();
        yield sdk.init();
        if (first) throw new Error('aborted by user');
        yield sdk.success('second');
      })();
    }) as unknown as QueryFn;
    const provider = new ClaudeProvider({
      query,
      locate: () => '/bin/claude',
      runner: readyRunner,
      env: { PATH: '/bin' },
    });
    const session = await provider.startSession({ cwd: '/work' });
    await session.send({ text: 'first' }).finished;
    await session.send({ text: 'second' }).finished;
    await session.close();
    expect(calls[1]?.resume).toBe(SDK_SESSION);
  });
  it('continues a saved session and reports the id the SDK gives it', async () => {
    const { query, calls } = scriptedQuery([[sdk.init(), sdk.success('back')]]);
    const provider = new ClaudeProvider({
      query,
      locate: () => '/bin/claude',
      runner: readyRunner,
      env: { PATH: '/bin' },
    });
    const session = await provider.startSession({ cwd: '/work', resumeSessionId: 'saved-1' });
    const seen: string[] = [];
    session.onProviderSessionId((id) => seen.push(id));
    expect(session.providerSessionId).toBeNull();
    await session.send({ text: 'hi' }).finished;
    await session.close();
    expect(calls[0]?.resume).toBe('saved-1');
    expect(seen).toEqual([SDK_SESSION]);
    expect(session.providerSessionId).toBe(SDK_SESSION);
  });

  it('starts a new conversation and says so when the saved session cannot be resumed', async () => {
    const { query, calls } = scriptedQuery([
      [sdk.failure(['No conversation found with session ID: saved-1'])],
      [sdk.init(), sdk.success('fresh')],
    ]);
    const provider = new ClaudeProvider({
      query,
      locate: () => '/bin/claude',
      runner: readyRunner,
      env: { PATH: '/bin' },
    });
    const session = await provider.startSession({ cwd: '/work', resumeSessionId: 'saved-1' });
    const events: SessionEvent[] = [];
    session.onEvent((event) => events.push(event));
    const done = await session.send({ text: 'hi' }).finished;
    await session.close();
    expect(done.type).toBe('done');
    expect(calls[0]?.resume).toBe('saved-1');
    expect(calls[1]?.resume).toBeUndefined();
    const text = events.filter((event) => event.type === 'text');
    expect(text[0]?.type === 'text' ? text[0].text : '').toContain('new one');
  });

  it('does not retry a resumed turn that already answered before failing', async () => {
    const { query, calls } = scriptedQuery([
      [sdk.init(), sdk.delta('partial'), sdk.failure(['boom'])],
    ]);
    const provider = new ClaudeProvider({
      query,
      locate: () => '/bin/claude',
      runner: readyRunner,
      env: { PATH: '/bin' },
    });
    const session = await provider.startSession({ cwd: '/work', resumeSessionId: 'saved-1' });
    const done = await session.send({ text: 'hi' }).finished;
    await session.close();
    expect(done.type).toBe('error');
    expect(calls).toHaveLength(1);
  });

  it('keeps the saved session and says nothing false when a resumed turn fails for another reason', async () => {
    const { query, calls } = scriptedQuery([
      [sdk.assistant([], 'authentication_failed'), sdk.failure(['Invalid login'])],
      [sdk.init(), sdk.success('later')],
    ]);
    const provider = new ClaudeProvider({
      query,
      locate: () => '/bin/claude',
      runner: readyRunner,
      env: { PATH: '/bin' },
    });
    const session = await provider.startSession({ cwd: '/work', resumeSessionId: 'saved-1' });
    const events: SessionEvent[] = [];
    session.onEvent((event) => events.push(event));
    const done = await session.send({ text: 'hi' }).finished;
    expect(done).toMatchObject({ type: 'error', code: 'not-authenticated' });
    expect(calls).toHaveLength(1);
    expect(events.some((event) => event.type === 'text')).toBe(false);
    expect(session.providerSessionId).toBeNull();
    // The next turn still resumes the saved conversation.
    await session.send({ text: 'again' }).finished;
    await session.close();
    expect(calls[1]?.resume).toBe('saved-1');
  });
});
