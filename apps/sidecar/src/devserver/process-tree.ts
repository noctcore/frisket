import { type ChildProcess, execFile, spawn } from 'node:child_process';

import { resolveInvocation } from '@frisket/providers';

export interface TreeCommand {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

/** How long a tree gets to exit after SIGTERM before it is killed. */
export const TREE_KILL_GRACE_MS = 3_000;

/**
 * Start a command as the root of its own process tree, with no shell. On macOS and Linux the
 * child leads a new process group, so the whole tree (a package manager, the Node process it
 * starts, and whatever that spawns) can be signalled at once. On Windows a `.cmd` shim runs
 * through `cmd.exe` the way the provider runs one, and `taskkill /T` ends the tree; the shell's
 * job object also ends it when the app exits.
 */
export function spawnTree(
  command: TreeCommand,
  platform: NodeJS.Platform = process.platform,
): ChildProcess {
  const invocation = resolveInvocation(command.program, command.args, platform);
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
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => {
      resolve();
    });
  });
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

/**
 * End a tree started by {@link spawnTree} and resolve once it is gone. POSIX: SIGTERM to the
 * group, then SIGKILL after the grace period; it waits for every process of the group, not just
 * the root, so a server that outlives its package manager is not left behind. Windows:
 * `taskkill /T /F`, which ends the root and its descendants.
 */
export async function killTree(
  child: ChildProcess,
  platform: NodeJS.Platform = process.platform,
  graceMs: number = TREE_KILL_GRACE_MS,
): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;
  if (platform === 'win32') {
    await new Promise<void>((resolve) => {
      execFile('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true }, () => {
        resolve();
      });
    });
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
