import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { DevServerFailure, DevServerStatus, SidecarEvent } from '@frisket/contracts';
import { isProcessAlive, waitForExit } from '@frisket/providers/testing';
import { afterEach, describe, expect, it } from 'vitest';

import type { DevServerCommands } from './dev-server.ts';
import {
  createDevServers,
  type DevServers,
  type DevServersDeps,
  devServerEnv,
  packageManagerCommands,
  templateCommands,
} from './dev-servers.ts';
import { exposedAddresses, LOOPBACK_HOST } from './free-port.ts';
import { resolvePackageManager } from './package-manager.ts';
import { createPortPool, type PortPool } from './port-pool.ts';

const FAKE_SERVER = fileURLToPath(
  new URL('../fixtures/devserver/fake-server.mjs', import.meta.url),
);

const TIMING = { backoffMs: 10, maxRestarts: 2, readyTimeoutMs: 10_000, pollMs: 25 };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'frisket-devserver-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'app'));
  await writeFile(join(root, 'app', 'package.json'), '{}');
  return root;
}

function fakeCommands(mode: string, install: DevServerCommands['install'] = null) {
  return (appRoot: string): DevServerCommands => ({
    runner: null,
    install,
    serve: (port) => ({
      program: process.execPath,
      args: [FAKE_SERVER, '--host', LOOPBACK_HOST, '--port', String(port), '--strictPort'],
      cwd: appRoot,
      env: { ...devServerEnv(process.env), FAKE_MODE: mode },
      lifeline: process.execPath,
    }),
  });
}

function harness(
  commandsFor: (appRoot: string) => DevServerCommands | DevServerFailure,
  roots: Record<string, string>,
  extra: Partial<DevServersDeps> = {},
) {
  const events: SidecarEvent[] = [];
  const waiters: (() => void)[] = [];
  const servers: DevServers = createDevServers({
    projectRoot: (projectId) => {
      const root = roots[projectId];
      return root === undefined ? Promise.reject(new Error('unknown')) : Promise.resolve(root);
    },
    emit: (event) => {
      events.push(event);
      for (const wake of waiters.splice(0)) wake();
    },
    commandsFor,
    timing: TIMING,
    ...extra,
  });
  cleanups.push(() => servers.stopAll());
  const statuses = (projectId: string): DevServerStatus[] =>
    events.flatMap((event) =>
      event.type === 'devserver.status' && event.status.projectId === projectId
        ? [event.status]
        : [],
    );
  const until = async (
    projectId: string,
    state: DevServerStatus['state'],
    withinMs = 15_000,
  ): Promise<DevServerStatus> => {
    const deadline = performance.now() + withinMs;
    for (;;) {
      const found = statuses(projectId).find((status) => status.state === state);
      if (found !== undefined) return found;
      if (performance.now() > deadline) {
        throw new Error(`${projectId} never reached ${state}: ${JSON.stringify(events)}`);
      }
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, 100);
      });
    }
  };
  const logLines = (projectId: string): string[] =>
    events.flatMap((event) =>
      event.type === 'devserver.log' && event.projectId === projectId ? [event.line] : [],
    );
  return { servers, events, statuses, until, logLines };
}

function httpStatus(port: number, host = LOOPBACK_HOST): Promise<number> {
  return new Promise((resolve, reject) => {
    get({ host, port, path: '/' }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    }).once('error', reject);
  });
}

function pidsFrom(lines: readonly string[], pattern: RegExp): number[] {
  return lines.flatMap((line) => {
    const match = pattern.exec(line);
    return match?.[1] === undefined ? [] : [Number(match[1])];
  });
}

describe('dev servers', () => {
  it('starts on a loopback port, answers 200 and leaves no process after stop', async () => {
    const root = await tempProject();
    const { servers, until, logLines } = harness(fakeCommands('tree'), { p1: root });

    const started = await servers.start('p1');
    expect(['starting', 'running']).toContain(started.state);
    const running = await until('p1', 'running');
    expect(running.url).toBe(`http://127.0.0.1:${String(running.port)}/`);
    expect(await httpStatus(running.port ?? 0)).toBe(200);
    // The server itself reports the address it bound: loopback, never all interfaces.
    expect(logLines('p1')).toContain(`fake server listening on 127.0.0.1:${String(running.port)}`);

    const pids = [
      ...pidsFrom(logLines('p1'), /^fake server pid (\d+)$/),
      ...pidsFrom(logLines('p1'), /^fake server child pid (\d+)$/),
    ];
    expect(pids).toHaveLength(2);
    expect(pids.every(isProcessAlive)).toBe(true);

    const stopped = await servers.stop('p1');
    expect(stopped).toMatchObject({ state: 'stopped', port: null, url: null });
    for (const pid of pids) expect(await waitForExit(pid, 2_000)).toBe(true);
    await expect(httpStatus(running.port ?? 0)).rejects.toThrow();
    expect(servers.status('p1').state).toBe('stopped');
  });

  it('gives two projects open at once different ports', async () => {
    const { servers, until } = harness(fakeCommands('ok'), {
      a: await tempProject(),
      b: await tempProject(),
    });
    await Promise.all([servers.start('a'), servers.start('b')]);
    const [a, b] = await Promise.all([until('a', 'running'), until('b', 'running')]);
    expect(a.port).not.toBeNull();
    expect(a.port).not.toBe(b.port);
    expect(await httpStatus(a.port ?? 0)).toBe(200);
    expect(await httpStatus(b.port ?? 0)).toBe(200);
  });

  it('restarts a crashing server with backoff, then reports failed with the last lines', async () => {
    const { servers, until, statuses } = harness(fakeCommands('crash'), {
      p1: await tempProject(),
    });
    await servers.start('p1');
    const failed = await until('p1', 'failed');
    expect(failed.failure?.code).toBe('crashed');
    expect(failed.failure?.lastLines).toContain('fake server: boom');
    expect(failed.failure?.lastLines.at(-1)).toMatch(/exited \(code 1\)/);
    expect(failed.restarts).toBe(TIMING.maxRestarts);
    expect(statuses('p1').filter((status) => status.state === 'restarting')).toHaveLength(
      TIMING.maxRestarts,
    );
    expect(failed).toMatchObject({ port: null, url: null });
    expect(servers.status('p1').state).toBe('failed');
  });

  it('picks another port when the picked one is taken before the server binds it', async () => {
    // It drops every connection, so a probe of the taken port never counts as an answer.
    const squatter: Server = createServer((socket) => {
      socket.destroy();
    });
    await new Promise<void>((resolve) =>
      squatter.listen({ host: LOOPBACK_HOST, port: 0 }, resolve),
    );
    cleanups.push(
      () =>
        new Promise((resolve) => {
          squatter.close(() => {
            resolve();
          });
        }),
    );
    const taken = (squatter.address() as { port: number }).port;
    let picks = 0;
    const realPool = createPortPool();
    // The first pick hands out the squatted port, as a race with another program would.
    const pool = createPortPool(
      () => (picks++ === 0 ? Promise.resolve(taken) : realPool.reserve('x', null)),
      (port) => (port === taken ? Promise.resolve(false) : Promise.resolve(true)),
    );
    const { servers, until, statuses } = harness(
      fakeCommands('ok'),
      { p1: await tempProject() },
      { ports: pool },
    );
    await servers.start('p1');
    const running = await until('p1', 'running');
    expect(running.port).not.toBe(taken);
    expect(running.restarts).toBe(0);
    expect(statuses('p1').some((status) => status.state === 'failed')).toBe(false);
  });

  it('reports a failed install with its last lines and never starts the server', async () => {
    const root = await tempProject();
    const install = {
      program: process.execPath,
      args: ['-e', 'console.error("ERR_PNPM_OUTDATED_LOCKFILE"); process.exit(3)'],
      cwd: join(root, 'app'),
      env: devServerEnv(process.env),
    };
    const { servers, until, statuses } = harness(fakeCommands('ok', install), { p1: root });
    expect((await servers.start('p1')).state).toBe('installing');
    const failed = await until('p1', 'failed');
    expect(failed.failure).toMatchObject({
      code: 'install-failed',
      message: 'package.json and pnpm-lock.yaml disagree; run pnpm install in the project',
    });
    expect(failed.failure?.lastLines).toEqual(['ERR_PNPM_OUTDATED_LOCKFILE']);
    expect(statuses('p1').some((status) => status.state === 'starting')).toBe(false);
  });

  it('fails a project without an app folder before running anything', async () => {
    const root = await mkdtemp(join(tmpdir(), 'frisket-devserver-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const { servers } = harness(fakeCommands('ok'), { p1: root });
    const status = await servers.start('p1');
    expect(status).toMatchObject({ state: 'failed', failure: { code: 'app-missing' } });
    expect(servers.status('p1').state).toBe('failed');
  });

  it('stops every server on shutdown', async () => {
    const { servers, until, logLines } = harness(fakeCommands('tree'), {
      a: await tempProject(),
      b: await tempProject(),
    });
    await Promise.all([servers.start('a'), servers.start('b')]);
    await Promise.all([until('a', 'running'), until('b', 'running')]);
    const pids = ['a', 'b'].flatMap((id) => pidsFrom(logLines(id), /pid (\d+)$/));
    expect(pids).toHaveLength(4);
    await servers.stopAll();
    for (const pid of pids) expect(await waitForExit(pid, 2_000)).toBe(true);
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Counts how often the commands were built, which is once per server created. */
function counted(commandsFor: (appRoot: string) => DevServerCommands) {
  const calls = { count: 0 };
  return {
    calls,
    commandsFor: (appRoot: string) => {
      calls.count++;
      return commandsFor(appRoot);
    },
  };
}

describe('dev servers under concurrent requests', () => {
  it('runs one server for two concurrent starts of a project', async () => {
    const root = deferred<string>();
    const { calls, commandsFor } = counted(fakeCommands('tree'));
    const { servers, until, logLines } = harness(
      commandsFor,
      {},
      { projectRoot: () => root.promise },
    );
    const first = servers.start('p1');
    const second = servers.start('p1');
    root.resolve(await tempProject());
    await Promise.all([first, second]);
    await until('p1', 'running');
    expect(calls.count).toBe(1);
    expect(pidsFrom(logLines('p1'), /^fake server pid (\d+)$/)).toHaveLength(1);
    const pids = pidsFrom(logLines('p1'), /pid (\d+)$/);
    await servers.stop('p1');
    for (const pid of pids) expect(await waitForExit(pid, 2_000)).toBe(true);
  });

  it('starts nothing when the project is stopped while its folder is resolved', async () => {
    const root = deferred<string>();
    const { calls, commandsFor } = counted(fakeCommands('ok'));
    const { servers, statuses } = harness(commandsFor, {}, { projectRoot: () => root.promise });
    const started = servers.start('p1');
    // Let the start reach the folder lookup before the stop arrives.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await servers.stop('p1');
    root.resolve(await tempProject());
    expect((await started).state).toBe('stopped');
    expect(calls.count).toBe(0);
    expect(statuses('p1')).toEqual([]);
    expect(servers.status('p1').state).toBe('stopped');
  });

  it('starts nothing when shutdown runs while a start resolves its folder', async () => {
    const root = deferred<string>();
    const { calls, commandsFor } = counted(fakeCommands('ok'));
    const { servers } = harness(commandsFor, {}, { projectRoot: () => root.promise });
    const started = servers.start('p1');
    // Let the start reach the folder lookup before the stop arrives.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await servers.stopAll();
    root.resolve(await tempProject());
    expect((await started).state).toBe('stopped');
    expect(calls.count).toBe(0);
  });

  it('gives a port back when the server stops while the port is being reserved', async () => {
    const reserved = deferred<number>();
    const held = new Set<number>();
    const ports: PortPool = {
      reserve: async () => {
        const port = await reserved.promise;
        held.add(port);
        return port;
      },
      release: (_owner, port) => {
        held.delete(port);
      },
      isFree: () => Promise.resolve(true),
    };
    const { servers, until } = harness(fakeCommands('ok'), { p1: await tempProject() }, { ports });
    await servers.start('p1');
    await until('p1', 'starting');
    await servers.stop('p1');
    reserved.resolve(4567);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(held.size).toBe(0);
  });

  it('cancels the restart backoff when the server stops', async () => {
    const signals: AbortSignal[] = [];
    const { servers, until } = harness(
      fakeCommands('crash'),
      { p1: await tempProject() },
      {
        sleep: (_ms, signal) => {
          signals.push(signal);
          return new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              resolve();
            });
          });
        },
      },
    );
    await servers.start('p1');
    await until('p1', 'restarting');
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);
    await servers.stop('p1');
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe('dev server output and exposure', () => {
  it('keeps the last line a server writes when it crashes after it answered', async () => {
    const { servers, until } = harness(fakeCommands('crash-later'), { p1: await tempProject() });
    await servers.start('p1');
    const failed = await until('p1', 'failed');
    expect(failed.failure?.code).toBe('crashed');
    const lines = failed.failure?.lastLines ?? [];
    expect(lines.filter((line) => line === 'fatal after ready')).toHaveLength(
      TIMING.maxRestarts + 1,
    );
  });

  it('caps a burst of log lines and reports how many were not shown', async () => {
    const { servers, until, logLines } = harness(fakeCommands('spam'), { p1: await tempProject() });
    await servers.start('p1');
    await until('p1', 'running');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const lines = logLines('p1');
    expect(lines.filter((line) => line.startsWith('spam line')).length).toBeLessThan(3000);
    expect(lines.some((line) => /^\[frisket\] \d+ log lines were not shown/.test(line))).toBe(true);
  });

  it('stops a server that also answers on another address', async () => {
    // Loopback stands in for a network address here, so the check runs on any machine.
    const { servers, until } = harness(
      fakeCommands('tree'),
      { p1: await tempProject() },
      { exposed: () => ['127.0.0.1'] },
    );
    await servers.start('p1');
    const failed = await until('p1', 'failed');
    expect(failed.failure?.code).toBe('not-loopback');
    expect(failed.failure?.lastLines.at(-1)).toBe('the dev server answered on 127.0.0.1');
    expect(failed.restarts).toBe(0);
  });

  // Listens on 0.0.0.0: never in a local Windows run, where the firewall would prompt for node.
  it.runIf(
    exposedAddresses().length > 0 &&
      !(process.platform === 'win32' && process.env.CI === undefined),
  )('stops a server that binds every interface', async () => {
    const { servers, until, logLines } = harness(fakeCommands('all'), {
      p1: await tempProject(),
    });
    await servers.start('p1');
    const failed = await until('p1', 'failed');
    expect(failed.failure?.code).toBe('not-loopback');
    for (const pid of pidsFrom(logLines('p1'), /pid (\d+)$/)) {
      expect(await waitForExit(pid, 2_000)).toBe(true);
    }
  });

  it('sends no running status when a stop lands during the exposure check', async () => {
    const held: { stop: Promise<DevServerStatus> | null } = { stop: null };
    const { servers, until, statuses } = harness(
      fakeCommands('ok'),
      { p1: await tempProject() },
      {
        exposed: () => {
          held.stop ??= servers.stop('p1');
          return [];
        },
      },
    );
    await servers.start('p1');
    await until('p1', 'stopped');
    await held.stop;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(statuses('p1').map((status) => status.state)).not.toContain('running');
    expect(servers.status('p1').state).toBe('stopped');
  });

  it('passes a server bound to loopback only', async () => {
    const { servers, until, statuses } = harness(fakeCommands('ok'), { p1: await tempProject() });
    await servers.start('p1');
    await until('p1', 'running');
    expect(statuses('p1').some((status) => status.state === 'failed')).toBe(false);
  });
});

describe('template commands', () => {
  const manager = { runner: 'pnpm' as const, program: '/bin/pnpm', prefixArgs: [] };

  it('binds Vite to the loopback address and exactly the picked port', () => {
    const commands = templateCommands('/p/app', manager, {});
    const serve = commands.serve(51234);
    expect(serve.args).toEqual([
      'exec',
      'vite',
      '--host',
      '127.0.0.1',
      '--port',
      '51234',
      '--strictPort',
    ]);
    expect(serve.args).not.toContain('0.0.0.0');
    expect(commands.install?.args.slice(0, 2)).toEqual(['install', '--frozen-lockfile']);
  });

  it('runs pnpm through corepack when there is no pnpm', () => {
    const commands = templateCommands(
      '/p/app',
      { runner: 'corepack', program: '/bin/corepack', prefixArgs: ['pnpm'] },
      {},
    );
    expect(commands.serve(1).args.slice(0, 3)).toEqual(['pnpm', 'exec', 'vite']);
  });

  it('keeps unrelated secrets out of the environment and turns prompts off', () => {
    const env = devServerEnv({
      PATH: '/bin',
      AWS_SECRET_ACCESS_KEY: 'x',
      CLAUDE_CODE_OAUTH_TOKEN: 'x',
      ANTHROPIC_BASE_URL: 'https://proxy.example',
      ANTHROPIC_API_KEY: 'x',
      ANTHROPIC_CUSTOM_HEADERS: 'x',
      NPM_CONFIG_REGISTRY: 'https://registry.example',
    });
    expect(env).toMatchObject({
      PATH: '/bin',
      NPM_CONFIG_REGISTRY: 'https://registry.example',
      COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    });
    for (const name of [
      'AWS_SECRET_ACCESS_KEY',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'ANTHROPIC_BASE_URL',
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_CUSTOM_HEADERS',
    ]) {
      expect(env).not.toHaveProperty(name);
    }
  });

  it('passes the studio origin on to the dev server only when one is named', () => {
    expect(devServerEnv({ PATH: '/bin' })).not.toHaveProperty('FRISKET_STUDIO_ORIGIN');
    expect(
      devServerEnv({ PATH: '/bin', FRISKET_STUDIO_ORIGIN: 'http://127.0.0.1:5403' }),
    ).toMatchObject({ FRISKET_STUDIO_ORIGIN: 'http://127.0.0.1:5403' });
  });
});

describe('package manager resolution', () => {
  const finder =
    (found: Record<string, string>) =>
    (name: string): string | null =>
      found[name] ?? null;

  it('prefers pnpm on the PATH', () => {
    expect(
      resolvePackageManager({ find: finder({ pnpm: '/bin/pnpm', corepack: '/bin/corepack' }) }),
    ).toEqual({ runner: 'pnpm', program: '/bin/pnpm', prefixArgs: [] });
  });

  it('falls back to corepack, which ships with Node', () => {
    expect(resolvePackageManager({ find: finder({ corepack: '/bin/corepack' }) })).toEqual({
      runner: 'corepack',
      program: '/bin/corepack',
      prefixArgs: ['pnpm'],
    });
  });

  it('reports package-manager-missing from start when neither is there', async () => {
    expect(resolvePackageManager({ find: finder({}) })).toBeNull();
    const { servers, events } = harness(
      (appRoot) => packageManagerCommands(appRoot, { PATH: '/nowhere', Path: 'C:\\nowhere' }),
      { p1: await tempProject() },
    );
    const status = await servers.start('p1');
    expect(status).toMatchObject({
      state: 'failed',
      failure: { code: 'package-manager-missing', lastLines: [] },
    });
    expect(events).toEqual([{ type: 'devserver.status', status }]);
    expect(servers.status('p1')).toEqual(status);
  });
});
