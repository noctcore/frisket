import type { ChildProcess } from 'node:child_process';

/** The CLI children this process started and has not seen exit. */
const tracked = new Set<ChildProcess>();
let hooked = false;

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/**
 * Kill every tracked child at once. Synchronous, so it also works from an `exit` handler: the
 * sidecar leaves through `process.exit`, which skips the timers the SDK uses for its own
 * SIGTERM and SIGKILL, so a CLI that traps SIGTERM would otherwise outlive the sidecar.
 */
export function killTrackedChildren(): void {
  for (const child of tracked) {
    try {
      child.kill('SIGKILL');
    } catch {
      // Already gone or not ours to kill; nothing more to do.
    }
  }
}

/** Remember a child until it exits, and make sure it dies with this process. */
export function trackChild(child: ChildProcess): void {
  if (!hooked) {
    hooked = true;
    process.on('exit', killTrackedChildren);
  }
  if (hasExited(child)) return;
  tracked.add(child);
  const forget = (): void => {
    tracked.delete(child);
  };
  child.once('exit', forget);
  child.once('error', () => {
    if (hasExited(child) || child.pid === undefined) forget();
  });
}

/** Resolves true once the child has exited, or false if it is still alive after `withinMs`. */
export function waitForChildExit(child: ChildProcess, withinMs: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, withinMs);
    const onExit = (): void => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

/**
 * Kill the given children outright and wait (bounded) for each to be gone. Returns how many were
 * still alive after `withinMs` (a SIGKILL that did not take). Those stay registered, so the
 * session's dispose and the process exit hook try again.
 */
export async function killChildren(
  children: Iterable<ChildProcess>,
  withinMs: number,
): Promise<number> {
  const alive = [...children].filter((child) => !hasExited(child));
  for (const child of alive) {
    try {
      child.kill('SIGKILL');
    } catch {
      // The wait below reports whether it is really gone.
    }
  }
  const exited = await Promise.all(alive.map((child) => waitForChildExit(child, withinMs)));
  return exited.filter((gone) => !gone).length;
}
