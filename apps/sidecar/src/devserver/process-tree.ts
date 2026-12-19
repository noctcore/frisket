import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { join } from 'node:path';

import { resolveInvocation } from '@frisket/providers';

export interface TreeCommand {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /**
   * A Node executable that runs the lifeline at the root of the tree on macOS and Linux (see
   * {@link LIFELINE_SCRIPT}). The dev server needs Node anyway: pnpm and Vite run on it.
   */
  readonly lifeline?: string;
}

/** How long a tree gets to exit after SIGTERM before it is killed. */
export const TREE_KILL_GRACE_MS = 3_000;

/**
 * The lifeline: a few lines of Node that lead the tree's process group, start the real command
 * inside it, and hold a stdin pipe from the sidecar. When the sidecar dies without shutting
 * down (a crash, an out of memory kill, SIGKILL), the pipe closes and the lifeline signals its
 * own group: SIGTERM, then SIGKILL after the grace period, which ends the lifeline too. It
 * ignores SIGTERM itself, so a stop from the sidecar (a group signal) ends the command first and
 * the lifeline leaves with the command's exit code. It is an inline script for `node -e`, so the
 * compiled sidecar, `bun run` in development and the tests all start it the same way, with no
 * file to ship and no pid file.
 */
export const LIFELINE_SCRIPT = `
const { spawn } = require('node:child_process');
const [file, args, graceMs] = JSON.parse(process.argv[1]);
let ending = false;
const end = () => {
  if (ending) return;
  ending = true;
  try { process.kill(0, 'SIGTERM'); } catch {}
  setTimeout(() => {
    try { process.kill(0, 'SIGKILL'); } catch {}
    process.exit(1);
  }, graceMs);
};
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {});
const child = spawn(file, args, { stdio: ['ignore', 'inherit', 'inherit'] });
child.on('error', (error) => {
  process.stderr.write('could not start ' + file + ': ' + error.message + '\\n');
  process.exit(127);
});
child.on('exit', (code) => {
  if (!ending) process.exit(code ?? 1);
});
process.stdin.on('end', end);
process.stdin.on('close', end);
process.stdin.on('error', end);
process.stdin.resume();
`;

/**
 * Start a command as the root of its own process tree, with no shell. On macOS and Linux the
 * root is the lifeline (when the command names one), which leads a new process group, so the
 * whole tree (a package manager, the Node process it starts, and whatever that spawns) can be
 * signalled at once and ends by itself when the sidecar dies. On Windows a `.cmd` shim runs
 * through `cmd.exe` the way the provider runs one, `taskkill /T` ends the tree, and the shell's
 * job object ends it when the app or the sidecar exits.
 */
export function spawnTree(
  command: TreeCommand,
  platform: NodeJS.Platform = process.platform,
): ChildProcess {
  const invocation = resolveInvocation(command.program, command.args, platform);
  const lifeline = platform !== 'win32' ? command.lifeline : undefined;
  if (lifeline !== undefined) {
    const payload = JSON.stringify([invocation.file, invocation.args, TREE_KILL_GRACE_MS]);
    return spawn(lifeline, ['-e', LIFELINE_SCRIPT, payload], {
      cwd: command.cwd,
      env: command.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
  }
  return spawn(invocation.file, invocation.args, {
    cwd: command.cwd,
    env: command.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: platform !== 'win32',
    windowsHide: true,
    windowsVerbatimArguments: invocation.verbatim,
  });
}

function exited(child: ChildProcess): Promise<void> {
  if (hasExited(child)) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => {
      resolve();
    });
  });
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

/** Probes whether any process of the group still exists. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitForGroup(pid: number, withinMs: number): Promise<boolean> {
  const deadline = performance.now() + withinMs;
  while (groupAlive(pid)) {
    if (performance.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return true;
}

/** `taskkill.exe` by its full path, so a program named taskkill earlier on the PATH never runs. */
export function taskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? 'C:\\Windows';
  return join(root, 'System32', 'taskkill.exe');
}

export interface KillTreeOptions {
  readonly platform?: NodeJS.Platform;
  readonly graceMs?: number;
  /** Runs taskkill on Windows; injected so tests can see whether it ran. */
  readonly taskkill?: (program: string, args: readonly string[]) => Promise<void>;
}

const runTaskkill = (program: string, args: readonly string[]): Promise<void> =>
  new Promise((resolve) => {
    execFile(program, [...args], { windowsHide: true }, () => {
      resolve();
    });
  });

/**
 * End a tree started by {@link spawnTree} and resolve once it is gone. POSIX: SIGTERM to the
 * group, then SIGKILL after the grace period; it waits for every process of the group, not just
 * the root, so a server that outlives its package manager is not left behind. Windows:
 * `taskkill /T /F` on a root that is still running. Once the root has exited its pid may belong
 * to another program, so taskkill is skipped and the job object ends what is left of the tree.
 */
export async function killTree(child: ChildProcess, options: KillTreeOptions = {}): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;
  const platform = options.platform ?? process.platform;
  const graceMs = options.graceMs ?? TREE_KILL_GRACE_MS;
  if (platform === 'win32') {
    if (!hasExited(child)) {
      await (options.taskkill ?? runTaskkill)(taskkillPath(), ['/T', '/F', '/PID', String(pid)]);
    }
    await exited(child);
    return;
  }
  signalGroup(pid, 'SIGTERM');
  if (!(await waitForGroup(pid, graceMs))) {
    signalGroup(pid, 'SIGKILL');
    await waitForGroup(pid, graceMs);
  }
  await exited(child);
}
