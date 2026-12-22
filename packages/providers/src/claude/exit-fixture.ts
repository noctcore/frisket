/**
 * Run as its own process by `claude-session.test.ts`: a Claude session whose CLI child traps
 * SIGTERM, closed the way the sidecar's shutdown does, followed by `process.exit` when the
 * deadline passes. Prints the child's pid. Not part of the package's exports.
 */
import { ClaudeSession, type QueryFn } from './claude-session.ts';
import type { Options } from './sdk.ts';

const query = ((params: { options?: Options }) => {
  const spawnCli = params.options?.spawnClaudeCodeProcess;
  if (spawnCli === undefined) throw new Error('spawnClaudeCodeProcess is not set');
  const child = spawnCli({
    command: process.execPath,
    args: ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
    env: {},
    signal: new AbortController().signal,
  }) as unknown as { pid?: number };
  process.stdout.write(`pid ${String(child.pid)}\n`);
  const stream = (async function* () {
    await new Promise(() => undefined);
    yield undefined;
  })();
  return Object.assign(stream, { close: () => undefined });
}) as unknown as QueryFn;

const session = new ClaudeSession({
  id: 'exit-fixture',
  providerId: 'claude',
  options: { cwd: process.cwd() },
  launch: { path: '/bin/claude', runtime: null },
  query,
  env: {},
  timeouts: { interruptMs: 60_000, disposeMs: 60_000 },
});
session.send({ text: 'go' });
// Shutdown inside the SDK's grace window: the abort has not turned into a signal yet. The close
// waits until the query has started (a turn stopped before it starts never spawns a child).
setTimeout(() => {
  void session.close();
}, 100);
setTimeout(() => {
  // The sidecar's shutdown deadline ends in `process.exit`; that exit is what this fixture tests.
  // eslint-disable-next-line noctcore-code-quality/no-process-exit
  process.exit(0);
}, 400);
