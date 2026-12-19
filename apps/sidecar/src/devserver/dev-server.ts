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
import { LOOPBACK_HOST } from './free-port.ts';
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
  /** Restarts allowed before the server is reported `failed`. */
  readonly maxRestarts: number;
  /** A server that ran this long before it crashed starts a fresh restart budget. */
  readonly stableAfterMs: number;
  readonly pollMs: number;
}

export const DEFAULT_DEV_SERVER_TIMING: DevServerTiming = {
  readyTimeoutMs: 60_000,
  installTimeoutMs: 10 * 60_000,
  backoffMs: 500,
  maxRestarts: 3,
  stableAfterMs: 30_000,
  pollMs: 150,
};

/** A port picked between a check and the server's bind can be lost; this many picks per start. */
const PORT_ATTEMPTS = 5;
/** Longer log lines are cut, so one runaway line cannot hold much memory. */
const MAX_LOG_LINE_CHARS = 2_000;

export interface DevServerLogLine {
  readonly phase: 'install' | 'server';
  readonly stream: 'stdout' | 'stderr';
  readonly line: string;
}

export interface DevServerOptions {
  readonly projectId: string;
  readonly commands: DevServerCommands;
  readonly ports: PortPool;
  readonly onStatus: (status: DevServerStatus) => void;
  readonly onLog: (line: DevServerLogLine) => void;
  readonly timing?: Partial<DevServerTiming>;
  /** Answers when the server is up; any HTTP response counts. Injected for tests. */
  readonly probe?: (port: number) => Promise<boolean>;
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

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

type ServeOutcome =
  | { readonly kind: 'stale' }
  | { readonly kind: 'port-taken' }
  | { readonly kind: 'exited'; readonly ranMs: number; readonly ready: boolean };

class StoppedError extends Error {}

/**
 * One project's dev server: installs, starts on a loopback port, waits for its first answer,
 * restarts it with backoff when it crashes and reports `failed` with the last log lines once the
 * restart budget is spent. Every start or stop bumps a generation, so work started for an older
 * one stops at its next step instead of racing the new one.
 */
export class DevServer {
  private readonly timing: DevServerTiming;
  private readonly probe: (port: number) => Promise<boolean>;
  private generation = 0;
  private state: DevServerState = 'stopped';
  private port: number | null = null;
  private restarts = 0;
  private failure: DevServerFailure | null = null;
  private child: ChildProcess | null = null;
  private lastLines: string[] = [];

  private readonly options: DevServerOptions;

  constructor(options: DevServerOptions) {
    this.options = options;
    this.timing = { ...DEFAULT_DEV_SERVER_TIMING, ...options.timing };
    this.probe = options.probe ?? httpProbe;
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
    const child = this.child;
    this.child = null;
    if (child !== null) await killTree(child);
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
        this.fail(
          generation,
          'install-failed',
          code === null
            ? 'the dependency install ran past its time limit'
            : `the dependency install exited with code ${String(code)}`,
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
      this.check(generation);
      this.port = port;
      const outcome = await this.serveOnce(generation, port);
      if (outcome.kind === 'stale') return;
      if (outcome.kind === 'port-taken') {
        this.releasePort();
        if (++portAttempts >= PORT_ATTEMPTS) {
          this.fail(generation, 'port-unavailable', 'another program kept taking the picked port');
          return;
        }
        continue;
      }
      if (outcome.ready && outcome.ranMs >= this.timing.stableAfterMs) this.restarts = 0;
      this.restarts++;
      if (this.restarts > this.timing.maxRestarts) {
        this.fail(
          generation,
          'crashed',
          outcome.ready
            ? 'the dev server kept crashing'
            : 'the dev server kept exiting before it answered',
        );
        return;
      }
      this.setState('restarting');
      await delay(this.timing.backoffMs * 2 ** (this.restarts - 1));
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
    if (ready) this.setState('running');
    await exit;
    // A package manager can exit while its server lives on; end the rest of the tree too.
    await killTree(child);
    if (this.child === child) this.child = null;
    if (generation !== this.generation) return { kind: 'stale' };
    const ranMs = performance.now() - startedAt;
    if (!ready && !(await this.options.ports.isFree(port))) return { kind: 'port-taken' };
    this.remember(`the dev server exited (code ${String(child.exitCode ?? child.signalCode)})`);
    return { kind: 'exited', ranMs, ready };
  }

  private spawn(command: TreeCommand, phase: DevServerLogLine['phase']): ChildProcess {
    const child = spawnTree(command);
    this.child = child;
    for (const stream of ['stdout', 'stderr'] as const) {
      const buffer = new LineBuffer(64 * 1024);
      child[stream]?.on('data', (chunk: Buffer) => {
        for (const raw of buffer.push(chunk).lines) {
          const line = raw.length > MAX_LOG_LINE_CHARS ? raw.slice(0, MAX_LOG_LINE_CHARS) : raw;
          this.remember(line);
          this.options.onLog({ phase, stream, line });
        }
      });
    }
    return child;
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
