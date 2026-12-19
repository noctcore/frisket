import type { ChildProcess } from 'node:child_process';
import { get } from 'node:http';

import {
  DEV_SERVER_LAST_LINES,
  type DevServerFailure,
  type DevServerFailureCode,
  type DevServerState,
  type DevServerStatus,
  type PackageManagerRunner,
} from '@frisket/contracts';

import { LineBuffer } from '../line-buffer.ts';
import { exposedAddresses, LOOPBACK_HOST, reachableAt } from './free-port.ts';
import type { PortPool } from './port-pool.ts';
import { killTree, spawnTree, type TreeCommand } from './process-tree.ts';

/** What a dev server runs: an optional install before the first start, then the server itself. */
export interface DevServerCommands {
  readonly install: TreeCommand | null;
  /** The server command for a port. It must listen on 127.0.0.1 and that port only. */
  readonly serve: (port: number) => TreeCommand;
  readonly runner: PackageManagerRunner | null;
}

export interface DevServerTiming {
  /** How long the server may take to answer its first HTTP request after it starts. */
  readonly readyTimeoutMs: number;
  readonly installTimeoutMs: number;
  /** The first restart waits this long; each further one doubles it. */
  readonly backoffMs: number;
  /** Restarts allowed; the next crash reports `failed`. */
  readonly maxRestarts: number;
  /** A server that ran this long before it crashed starts a fresh restart budget. */
  readonly stableAfterMs: number;
  readonly pollMs: number;
  /** At most `logBurst` log events per `logWindowMs`; the rest are counted and reported once. */
  readonly logBurst: number;
  readonly logWindowMs: number;
}

export const DEFAULT_DEV_SERVER_TIMING: DevServerTiming = {
  readyTimeoutMs: 60_000,
  installTimeoutMs: 10 * 60_000,
  backoffMs: 500,
  maxRestarts: 3,
  stableAfterMs: 30_000,
  pollMs: 150,
  logBurst: 200,
  logWindowMs: 100,
};

/** A port picked between a check and the server's bind can be lost; this many picks per start. */
const PORT_ATTEMPTS = 5;
/** Longer log lines are cut, so one runaway line cannot hold much memory. */
const MAX_LOG_LINE_CHARS = 2_000;
/** How long to wait for a stopped tree's output pipes to close (an orphan can hold them). */
const CLOSE_WAIT_MS = 2_000;

export interface DevServerLogLine {
  readonly phase: 'install' | 'server';
  readonly stream: 'stdout' | 'stderr';
  readonly line: string;
}

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

export interface DevServerOptions {
  readonly projectId: string;
  readonly commands: DevServerCommands;
  readonly ports: PortPool;
  readonly onStatus: (status: DevServerStatus) => void;
  readonly onLog: (line: DevServerLogLine) => void;
  readonly timing?: Partial<DevServerTiming>;
  /** Answers when the server is up; any HTTP response counts. Injected for tests. */
  readonly probe?: (port: number) => Promise<boolean>;
  /** The backoff wait; resolves early when the signal aborts. Injected for tests. */
  readonly sleep?: Sleep;
  /** The machine's non-loopback addresses the server must not answer on. Injected for tests. */
  readonly exposed?: () => string[];
}

/** True once the server answers any HTTP request on the loopback port. */
function httpProbe(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const request = get({ host: LOOPBACK_HOST, port, path: '/', timeout: 2_000 }, (response) => {
      response.resume();
      resolve(true);
    });
    request.once('timeout', () => {
      request.destroy();
    });
    request.once('error', () => {
      resolve(false);
    });
  });
}

const sleepFor: Sleep = (ms, signal) =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Install errors with a cause the person can act on, by the code pnpm prints. */
const INSTALL_HINTS: readonly (readonly [string, string])[] = [
  [
    'ERR_PNPM_OUTDATED_LOCKFILE',
    'package.json and pnpm-lock.yaml disagree; run pnpm install in the project',
  ],
];

type ServeOutcome =
  | { readonly kind: 'stale' }
  | { readonly kind: 'port-taken' }
  | { readonly kind: 'exposed' }
  | { readonly kind: 'exited'; readonly ranMs: number; readonly ready: boolean };

class StoppedError extends Error {}

/**
 * One project's dev server: installs, starts on a loopback port, waits for its first answer,
 * restarts it with backoff when it crashes and reports `failed` with the last log lines once the
 * restart budget is spent. Every start or stop bumps a generation, so work started for an older
 * one stops at its next step instead of racing the new one.
 */
export class DevServer {
  private readonly options: DevServerOptions;
  private readonly timing: DevServerTiming;
  private readonly probe: (port: number) => Promise<boolean>;
  private readonly sleep: Sleep;
  private generation = 0;
  private abort = new AbortController();
  private state: DevServerState = 'stopped';
  private port: number | null = null;
  private restarts = 0;
  private failure: DevServerFailure | null = null;
  private child: ChildProcess | null = null;
  private lastLines: string[] = [];
  private logWindowStart = 0;
  private logCount = 0;
  private dropped = 0;
  private droppedPhase: DevServerLogLine['phase'] = 'server';
  private dropTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: DevServerOptions) {
    this.options = options;
    this.timing = { ...DEFAULT_DEV_SERVER_TIMING, ...options.timing };
    this.probe = options.probe ?? httpProbe;
    this.sleep = options.sleep ?? sleepFor;
  }

  status(): DevServerStatus {
    return {
      projectId: this.options.projectId,
      state: this.state,
      url: this.port === null ? null : `http://${LOOPBACK_HOST}:${String(this.port)}/`,
      port: this.port,
      restarts: this.restarts,
      packageManager: this.options.commands.runner,
      failure: this.failure,
    };
  }

  /** Start unless already on the way up or running. Returns at once; progress is in events. */
  start(): DevServerStatus {
    if (this.state !== 'stopped' && this.state !== 'failed') return this.status();
    const generation = ++this.generation;
    this.abort = new AbortController();
    this.restarts = 0;
    this.failure = null;
    this.lastLines = [];
    void this.run(generation).catch((error: unknown) => {
      if (error instanceof StoppedError || generation !== this.generation) return;
      this.fail(generation, 'crashed', error instanceof Error ? error.message : String(error));
    });
    return this.status();
  }

  /** Stop and resolve once the whole process tree is gone. */
  async stop(): Promise<DevServerStatus> {
    this.generation++;
    this.abort.abort();
    const child = this.child;
    this.child = null;
    if (child !== null) await killTree(child);
    this.flushDropped();
    this.releasePort();
    this.failure = null;
    this.setState('stopped');
    return this.status();
  }

  private async run(generation: number): Promise<void> {
    const { install } = this.options.commands;
    if (install !== null) {
      this.setState('installing');
      const code = await this.runInstall(generation, install);
      this.check(generation);
      if (code !== 0) {
        const hint = INSTALL_HINTS.find(([marker]) =>
          this.lastLines.some((line) => line.includes(marker)),
        );
        this.fail(
          generation,
          'install-failed',
          hint?.[1] ??
            (code === null
              ? 'the dependency install ran past its time limit'
              : `the dependency install exited with code ${String(code)}`),
        );
        return;
      }
    }
    let portAttempts = 0;
    for (;;) {
      this.setState('starting');
      let port: number;
      try {
        port = await this.options.ports.reserve(this.options.projectId, this.port);
      } catch (error) {
        this.check(generation);
        this.fail(generation, 'port-unavailable', `no free loopback port: ${String(error)}`);
        return;
      }
      if (generation !== this.generation) {
        // Stopped while the port was being reserved: give it back, nothing will bind it.
        this.options.ports.release(this.options.projectId, port);
        throw new StoppedError();
      }
      this.port = port;
      const outcome = await this.serveOnce(generation, port);
      if (outcome.kind === 'stale') return;
      if (outcome.kind === 'exposed') {
        this.fail(
          generation,
          'not-loopback',
          'the dev server answered on a network address, so it was stopped; check server.host in vite.config.ts',
        );
        return;
      }
      if (outcome.kind === 'port-taken') {
        this.releasePort();
        if (++portAttempts >= PORT_ATTEMPTS) {
          this.fail(generation, 'port-unavailable', 'another program kept taking the picked port');
          return;
        }
        continue;
      }
      if (outcome.ready && outcome.ranMs >= this.timing.stableAfterMs) this.restarts = 0;
      if (this.restarts >= this.timing.maxRestarts) {
        this.fail(
          generation,
          'crashed',
          outcome.ready
            ? 'the dev server kept crashing'
            : 'the dev server kept exiting before it answered',
        );
        return;
      }
      this.restarts++;
      this.setState('restarting');
      await this.sleep(this.timing.backoffMs * 2 ** (this.restarts - 1), this.abort.signal);
      this.check(generation);
    }
  }

  private runInstall(generation: number, command: TreeCommand): Promise<number | null> {
    const child = this.spawn(command, 'install');
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        void killTree(child).then(() => {
          resolve(null);
        });
      }, this.timing.installTimeoutMs);
      child.once('error', (error) => {
        this.remember(`could not start the install: ${error.message}`);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (this.child === child) this.child = null;
        if (generation !== this.generation) resolve(null);
        else resolve(code ?? 1);
      });
    });
  }

  private async serveOnce(generation: number, port: number): Promise<ServeOutcome> {
    const child = this.spawn(this.options.commands.serve(port), 'server');
    const startedAt = performance.now();
    let ready = false;
    const run = { exited: false };
    const exit = new Promise<void>((resolve) => {
      child.once('error', (error) => {
        this.remember(`could not start the dev server: ${error.message}`);
        run.exited = true;
        resolve();
      });
      child.once('exit', () => {
        run.exited = true;
        resolve();
      });
    });
    const closed = new Promise<void>((resolve) => {
      child.once('close', () => {
        resolve();
      });
    });
    const deadline = startedAt + this.timing.readyTimeoutMs;
    while (!run.exited && generation === this.generation) {
      if (await this.probe(port)) {
        ready = true;
        break;
      }
      if (performance.now() >= deadline) {
        this.remember(
          `the dev server did not answer within ${String(this.timing.readyTimeoutMs)} ms`,
        );
        await killTree(child);
        break;
      }
      await Promise.race([delay(this.timing.pollMs), exit]);
    }
    if (generation !== this.generation) return { kind: 'stale' };
    if (ready && (await this.answersBeyondLoopback(port))) {
      await killTree(child);
      if (this.child === child) this.child = null;
      return generation === this.generation ? { kind: 'exposed' } : { kind: 'stale' };
    }
    // A stop during the exposure check must not be followed by a `running` for a dead server.
    if (generation !== this.generation) return { kind: 'stale' };
    if (ready) this.setState('running');
    await exit;
    // A package manager can exit while its server lives on; end the rest of the tree too, then
    // wait for the output pipes to close so the last lines (a crash's stack) are in `lastLines`.
    await killTree(child);
    await Promise.race([closed, delay(CLOSE_WAIT_MS)]);
    if (this.child === child) this.child = null;
    if (generation !== this.generation) return { kind: 'stale' };
    const ranMs = performance.now() - startedAt;
    if (!ready && !(await this.options.ports.isFree(port))) return { kind: 'port-taken' };
    this.remember(`the dev server exited (code ${String(child.exitCode ?? child.signalCode)})`);
    return { kind: 'exited', ranMs, ready };
  }

  /**
   * True when the server also answers on one of the machine's network addresses. `--host`
   * wins over `server.host` in vite.config.ts, but a plugin can still change the host, and the
   * agent edits that file.
   */
  private async answersBeyondLoopback(port: number): Promise<boolean> {
    const addresses = (this.options.exposed ?? exposedAddresses)();
    const answers = await Promise.all(addresses.map((address) => reachableAt(address, port)));
    const exposed = addresses.filter((_, index) => answers[index]);
    if (exposed.length === 0) return false;
    this.remember(`the dev server answered on ${exposed.join(', ')}`);
    return true;
  }

  private spawn(command: TreeCommand, phase: DevServerLogLine['phase']): ChildProcess {
    const child = spawnTree(command);
    this.child = child;
    for (const stream of ['stdout', 'stderr'] as const) {
      const buffer = new LineBuffer(64 * 1024);
      const take = (lines: readonly string[]): void => {
        for (const raw of lines) {
          const line = raw.length > MAX_LOG_LINE_CHARS ? raw.slice(0, MAX_LOG_LINE_CHARS) : raw;
          this.remember(line);
          this.emitLog({ phase, stream, line });
        }
      };
      child[stream]?.on('data', (chunk: Buffer) => {
        take(buffer.push(chunk).lines);
      });
      // A last line without a newline (a crash often ends that way) still counts.
      child[stream]?.on('end', () => {
        take(buffer.push('\n').lines);
      });
    }
    return child;
  }

  /** Sends a log line unless this window's burst is spent; dropped lines are reported once. */
  private emitLog(line: DevServerLogLine): void {
    const now = performance.now();
    if (now - this.logWindowStart >= this.timing.logWindowMs) {
      this.flushDropped();
      this.logWindowStart = now;
      this.logCount = 0;
    }
    if (this.logCount < this.timing.logBurst) {
      this.logCount++;
      this.options.onLog(line);
      return;
    }
    this.dropped++;
    this.droppedPhase = line.phase;
    this.dropTimer ??= setTimeout(() => {
      this.dropTimer = null;
      this.flushDropped();
    }, this.timing.logWindowMs);
  }

  private flushDropped(): void {
    if (this.dropTimer !== null) clearTimeout(this.dropTimer);
    this.dropTimer = null;
    if (this.dropped === 0) return;
    const line = `[frisket] ${String(this.dropped)} log lines were not shown (too many at once)`;
    this.dropped = 0;
    this.options.onLog({ phase: this.droppedPhase, stream: 'stderr', line });
  }

  private remember(line: string): void {
    this.lastLines.push(line);
    if (this.lastLines.length > DEV_SERVER_LAST_LINES) this.lastLines.shift();
  }

  private check(generation: number): void {
    if (generation !== this.generation) throw new StoppedError();
  }

  private fail(generation: number, code: DevServerFailureCode, message: string): void {
    if (generation !== this.generation) return;
    this.flushDropped();
    this.releasePort();
    this.failure = { code, message, lastLines: [...this.lastLines] };
    this.setState('failed');
  }

  private releasePort(): void {
    if (this.port !== null) this.options.ports.release(this.options.projectId, this.port);
    this.port = null;
  }

  private setState(state: DevServerState): void {
    this.state = state;
    this.options.onStatus(this.status());
  }
}
