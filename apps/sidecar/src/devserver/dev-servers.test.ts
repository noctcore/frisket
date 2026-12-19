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
  devServerEnv,
  packageManagerCommands,
  templateCommands,
} from './dev-servers.ts';
import { LOOPBACK_HOST } from './free-port.ts';
import { resolvePackageManager } from './package-manager.ts';
import { createPortPool } from './port-pool.ts';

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
    }),
  });
}

function harness(
  commandsFor: (appRoot: string) => DevServerCommands | DevServerFailure,
  roots: Record<string, string>,
  ports = createPortPool(),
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
    ports,
    timing: TIMING,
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
    expect(failed.restarts).toBe(TIMING.maxRestarts + 1);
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
      pool,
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
    expect(failed.failure).toMatchObject({ code: 'install-failed' });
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
      NPM_CONFIG_REGISTRY: 'https://registry.example',
    });
    expect(env).toMatchObject({
      PATH: '/bin',
      NPM_CONFIG_REGISTRY: 'https://registry.example',
      COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    });
    expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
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
