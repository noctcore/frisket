import type { Sidecar } from './sidecar.ts';

/** The parts of `process` shutdown needs, injected so tests do not touch the real process. */
export interface ProcessHooks {
  on(signal: NodeJS.Signals, listener: () => void): void;
  exit(code: number): void;
}

/**
 * How long closing the sessions may take before the sidecar exits anyway. Shorter than the
 * desktop shell's grace period, so the sidecar ends its agent processes itself rather than
 * being killed with them still running.
 */
export const SHUTDOWN_DEADLINE_MS = 4_000;

/** Signals that end the sidecar. SIGHUP also arrives on Windows when the console closes. */
export const SHUTDOWN_SIGNALS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export interface ShutdownOptions {
  readonly process: ProcessHooks;
  readonly log: (message: string) => void;
  readonly deadlineMs?: number;
}

/**
 * Wires the signals to one shutdown path and returns it for the stdin-closed case. Shutting
 * down closes every session, which aborts its turn and so ends the agent CLI process the turn
 * started, then exits. It runs once, and exits even when closing the sessions hangs or throws.
 */
export function installShutdown(
  sidecar: Pick<Sidecar, 'shutdown'>,
  options: ShutdownOptions,
): (reason: string) => Promise<void> {
  let stopping: Promise<void> | null = null;
  const deadlineMs = options.deadlineMs ?? SHUTDOWN_DEADLINE_MS;
  const run = async (reason: string): Promise<void> => {
    options.log(`sidecar: shutting down (${reason})`);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'deadline'>((resolve) => {
      timer = setTimeout(() => {
        resolve('deadline');
      }, deadlineMs);
    });
    const closing = sidecar.shutdown().then(
      () => 'closed' as const,
      (error: unknown) => {
        options.log(`sidecar: closing sessions failed: ${String(error)}`);
        return 'closed' as const;
      },
    );
    const outcome = await Promise.race([closing, deadline]);
    clearTimeout(timer);
    if (outcome === 'deadline') {
      options.log(`sidecar: sessions did not close within the ${String(deadlineMs)} ms deadline`);
    }
    options.process.exit(0);
  };
  const stop = (reason: string): Promise<void> => {
    stopping ??= run(reason);
    return stopping;
  };
  for (const signal of SHUTDOWN_SIGNALS) {
    options.process.on(signal, () => {
      void stop(`received ${signal}`);
    });
  }
  return stop;
}
