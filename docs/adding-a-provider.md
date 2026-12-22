# Adding a provider

A provider is one subclass of `AgentProvider`, one subclass of `ProviderSession`, and one
`register` call. Nothing in the sidecar protocol, the Rust shell or the UI changes: they only see
provider ids, capabilities and session events. This walk-through uses the Codex CLI as the example;
it is not implemented.

## 1. Create the folder

```
packages/providers/src/codex/
  codex-provider.ts     the AgentProvider subclass
  codex-session.ts      the ProviderSession subclass
  detect.ts             detection, pure and testable
  event-mapper.ts       CLI output to session events
  *.test.ts
```

If the provider needs an SDK, import it in exactly one file (like `claude/sdk.ts`) and add a ban for
it next to `noAgentSdk` in `eslint.config.js`, with an exception for that one file.

## 2. Detection

`detect()` answers: is the CLI installed, which version, is it signed in. It must never throw,
prompt, or return account details. Reuse the helpers:

```ts
import { findExecutable } from '../process/find-executable.ts';
import { nodeCommandRunner } from '../process/command-runner.ts';

const path = findExecutable('codex', { fallbacks: codexFallbackPaths() });
const version = await nodeCommandRunner(path, ['--version']);
```

`findExecutable` handles `PATH`, `PATHEXT` and Windows `.cmd` shims; `nodeCommandRunner` runs with
fixed arguments, no shell, and a timeout. Inject both through the constructor so tests can fake them,
as `ClaudeProvider` does.

## 3. The provider class

```ts
export class CodexProvider extends AgentProvider {
  readonly id = 'codex';
  readonly displayName = 'Codex';

  override detect(options?: DetectOptions): Promise<ProviderDetection> {
    return detectCodex({ runner: this.runner, locate: this.locate, signal: options?.signal });
  }

  override capabilities(): ProviderCapabilities {
    return {
      streaming: true,
      interrupt: true,
      resume: true,
      fileEdits: true,
      costReporting: false,
      images: false,
      permissions: true,
      switchModel: false,
    };
  }

  override listModels(): Promise<ModelDescriptor[]> {
    return Promise.resolve([{ id: 'default', displayName: 'Default', isDefault: true }]);
  }

  protected override createSession(id: string, options: SessionOptions): ProviderSession {
    return new CodexSession({ id, providerId: this.id, options, executablePath: this.path });
  }
}
```

Capabilities are honest flags; the UI hides what a provider cannot do.

`switchModel` says the provider can change the model of an open chat (`session.setModel`). Declare
it only if `runTurn` reads `context.model`, the model the turn was started with, and never
`this.options.model`: the base class fixes `context.model` when a turn starts, so a change made
during a turn reaches only the next one. Pass the flag to the session as
`canSwitchModel: this.capabilities().switchModel` in `createSession` (the capability is the one
source of truth). `setModel` throws `unsupported` for a session built without it (the default), and
the composer then keeps the model fixed once the chat starts and says so beside the picker. `startSession` is inherited:
it runs `detect` and refuses with `not-installed` or `not-authenticated` before your session exists.

## 4. The session class

Implement `runTurn`. Emit events through `context.emit`, stop when `context.signal` aborts, and
return how the turn ended. Do not emit `started`, `done` or `error`: the base class does, exactly
once per turn.

```ts
class CodexSession extends ProviderSession {
  protected override async runTurn(input: TurnInput, context: TurnContext): Promise<TurnOutcome> {
    const run = startCodexTurn(input.text, { cwd: this.options.cwd, signal: context.signal });
    const mapper = new CodexEventMapper();
    for await (const item of run) {
      for (const draft of mapper.map(item)) context.emit(draft);
    }
    return mapper.finish(); // { reason: 'completed', result } or throws a ProviderError
  }

  protected override async terminateTurn(turnId: number): Promise<void> {
    // the turn ignored its abort for interruptMs: kill its CLI child and return once it has
    // really exited (the session stays busy until you do, bounded by terminateMs)
  }

  protected override async dispose(): Promise<void> {
    // release anything the session holds (a long-lived app-server process, for example)
  }
}
```

Map failures onto `ProviderError` codes (`not-authenticated`, `rate-limited`, `timeout`,
`provider-failure`, ...). The base class turns a thrown error into one `error` event; an abort
becomes `done { reason: "interrupted" }`. If `runTurn` ignores the abort for `interruptMs`, the base
class calls `terminateTurn` and ends the turn with one `error { code: "interrupt-timeout" }`; a
provider that runs a process must kill it there and wait for its exit before returning, or the
process outlives the turn and the next turn can start next to it. The base class does not end the
turn before `terminateTurn` returns (or `terminateMs`, 3 s, passes), and it never calls the hook for
a turn that already ended. Keep the child handle yourself (the Claude session starts the CLI through
the SDK's `spawnClaudeCodeProcess` option) and register it with `trackChild`, so the process exit
hook kills it even when the sidecar leaves through `process.exit` before any timer fires.

If the CLI asks before using tools, set the `permissions` capability and answer its callback with
`context.requestPermission({ toolName, input, paths, signal })`. Pass every path the call touches in
`paths`: the base class denies anything outside the project folder (or starting with `~`) without
asking, emits the `permission-request` event, waits for the reply and denies on interrupt, close
or timeout. The check is lexical and only sees the paths you pass, so commands and patterns are not
confined by it. Never approve on the CLI's behalf.

Report file changes as `file-edit` events after the tool result confirms them, and keep tool output
bounded (see `MAX_TOOL_RESULT_CHARS` in the Claude mapper).

## 5. Register it

In `apps/sidecar/src/registry.ts`:

```ts
return new ProviderRegistry().register(new ClaudeProvider()).register(new CodexProvider());
```

The first-boot screen lists it on the next start, because it renders whatever `providers.detect`
returns.

## 6. Prove it

Add a conformance run next to the provider:

```ts
const live = process.env.FRISKET_LIVE_CODEX === '1';

describe.runIf(live)('codex against the real CLI', () => {
  // The children the abort-ignoring variant started (kept by whatever spawns them).
  const stuckChildren: { exitCode: number | null }[] = [];

  describeProviderConformance('codex', {
    createProvider: () => new CodexProvider(),
    prompt: 'Reply with the single word: ready',
    longPrompt: 'Write a 600 word essay about letterpress printing.',
    cwd: mkdtempSync(join(tmpdir(), 'frisket-live-')),
    timeoutMs: 120_000,
    // The same provider with turns that ignore the abort, such as a wrapper that drops the
    // signal before it reaches the CLI. The suite checks the forced stop and the close bound.
    abortIgnoring: {
      createProvider: () => new CodexProvider({ dropAbort: true }),
      closeWithinMs: 6_000,
      // True while any work of the stuck turn is still alive, such as its CLI child. Checked
      // inside the terminal event, so a stop hook that does not wait for the exit fails too.
      workRunning: () => stuckChildren.some((child) => child.exitCode === null),
    },
    // Required when the provider sets the `permissions` capability.
    permissions: {
      prompt: 'Use the shell tool to run exactly this command: echo frisket',
    },
  });
});
```

Add unit tests for detection and the event mapper with a scripted stream, like
`claude/claude-session.test.ts`, so the default test run covers the mapping without the CLI. Then
add `FRISKET_LIVE_CODEX` to the `test` task's `env` in `turbo.json` and run `pnpm gate`.
