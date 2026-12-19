import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { DevServerFailure, DevServerStatus, SidecarEvent } from '@frisket/contracts';
import { PROJECT_LAYOUT } from '@frisket/core';
import { buildSubprocessEnv, findExecutable } from '@frisket/providers';

import {
  DevServer,
  type DevServerCommands,
  type DevServerOptions,
  type DevServerTiming,
} from './dev-server.ts';
import { LOOPBACK_HOST } from './free-port.ts';
import { type PackageManager, resolvePackageManager } from './package-manager.ts';
import { createPortPool, type PortPool } from './port-pool.ts';
import type { TreeCommand } from './process-tree.ts';

/** Variables a package manager reads for its registry, proxy and cache, passed to the install. */
const PACKAGE_MANAGER_ENV_PREFIXES = ['NPM_CONFIG_', 'PNPM_', 'COREPACK_'];

/**
 * Prefixes the agent CLI needs and a dev server never does. They can carry the person's
 * credentials (`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY`, custom headers), and install
 * scripts, `vite.config.ts` and its plugins all run in this environment.
 */
const AGENT_ENV_PREFIXES = ['ANTHROPIC_', 'CLAUDE_'];

/**
 * Names the studio's own origin when it is not one of the desktop app's (the browser dev shell,
 * `pnpm tauri dev`). The template's selection overlay plugin reads it to decide which pages may
 * frame the app and talk to the overlay; it checks every value itself.
 */
export const STUDIO_ORIGIN_ENV = 'FRISKET_STUDIO_ORIGIN';

/**
 * The environment a dev server and its install run with: the agent CLI's allowlist of system
 * variables without the agent's own prefixes, the package manager's settings, the studio origin
 * when one is named, no prompts and no colour codes in the log.
 */
export function devServerEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const passed: Record<string, string> = {};
  for (const [key, value] of Object.entries(parent)) {
    const upper = key.toUpperCase();
    if (value !== undefined && PACKAGE_MANAGER_ENV_PREFIXES.some((p) => upper.startsWith(p))) {
      passed[key] = value;
    }
  }
  const allowed = buildSubprocessEnv(parent, {
    overrides: {
      ...passed,
      ...(parent[STUDIO_ORIGIN_ENV] === undefined
        ? {}
        : { [STUDIO_ORIGIN_ENV]: parent[STUDIO_ORIGIN_ENV] }),
      COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      BROWSER: 'none',
    },
  });
  return Object.fromEntries(
    Object.entries(allowed).filter(
      ([key]) => !AGENT_ENV_PREFIXES.some((prefix) => key.toUpperCase().startsWith(prefix)),
    ),
  );
}

/**
 * The template's commands: `pnpm install --frozen-lockfile` (the template ships its lockfile),
 * then `pnpm exec vite --host 127.0.0.1 --port <n> --strictPort`, so Vite binds the loopback
 * address and exactly the picked port, and exits rather than drifting to another one.
 */
export function templateCommands(
  appRoot: string,
  manager: PackageManager,
  env: Readonly<Record<string, string>>,
  lifeline?: string,
): DevServerCommands {
  const run = (args: readonly string[]): TreeCommand => ({
    program: manager.program,
    args: [...manager.prefixArgs, ...args],
    cwd: appRoot,
    env,
    ...(lifeline === undefined ? {} : { lifeline }),
  });
  return {
    runner: manager.runner,
    install: run(['install', '--frozen-lockfile', '--config.confirmModulesPurge=false']),
    serve: (port) =>
      run(['exec', 'vite', '--host', LOOPBACK_HOST, '--port', String(port), '--strictPort']),
  };
}

export interface DevServersDeps {
  /** The project's root folder; the projects host's `open` in production. */
  readonly projectRoot: (projectId: string) => Promise<string>;
  readonly emit: (event: SidecarEvent) => void;
  /** The commands for a project's app folder, or the failure that stops it before it runs. */
  readonly commandsFor?: (appRoot: string) => DevServerCommands | DevServerFailure;
  readonly ports?: PortPool;
  readonly timing?: Partial<DevServerTiming>;
  readonly probe?: DevServerOptions['probe'];
  readonly sleep?: DevServerOptions['sleep'];
  readonly exposed?: DevServerOptions['exposed'];
}

export interface DevServers {
  start(projectId: string): Promise<DevServerStatus>;
  stop(projectId: string): Promise<DevServerStatus>;
  status(projectId: string): DevServerStatus;
  /** Stop every server; on shutdown. */
  stopAll(): Promise<void>;
}

const stoppedStatus = (projectId: string): DevServerStatus => ({
  projectId,
  state: 'stopped',
  url: null,
  port: null,
  restarts: 0,
  packageManager: null,
  failure: null,
});

/**
 * The template's commands with the package manager this machine has, or the typed failure when
 * it has none.
 */
export function packageManagerCommands(
  appRoot: string,
  parentEnv: NodeJS.ProcessEnv = process.env,
): DevServerCommands | DevServerFailure {
  const manager = resolvePackageManager({ env: parentEnv });
  const node = findExecutable('node', { env: parentEnv });
  if (manager === null || node === null) {
    return {
      code: 'package-manager-missing',
      message:
        node === null
          ? 'Node was not found. Install Node 22, which ships corepack to run pnpm.'
          : 'pnpm was not found, and neither was corepack to run it. Install Node 22, which ships corepack, or pnpm.',
      lastLines: [],
    };
  }
  return templateCommands(appRoot, manager, devServerEnv(parentEnv), node);
}

/**
 * Every project's dev server, by project id. Each project has at most one. The sidecar handles
 * requests concurrently, so a start that waits for the project's folder can overlap another
 * start, a stop or a removal: a second start joins the pending one, and a stop (or `stopAll`)
 * bumps the project's epoch, so a pending start that sees a changed epoch spawns nothing and
 * reports `stopped`. A start also waits for a stop still in progress.
 */
export function createDevServers(deps: DevServersDeps): DevServers {
  const servers = new Map<string, DevServer>();
  const failures = new Map<string, DevServerStatus>();
  const pending = new Map<string, Promise<DevServerStatus>>();
  const stopping = new Map<string, Promise<unknown>>();
  const epochs = new Map<string, number>();
  let globalEpoch = 0;
  const ports = deps.ports ?? createPortPool();
  const commandsFor = deps.commandsFor ?? packageManagerCommands;
  const emitStatus = (status: DevServerStatus): void => {
    deps.emit({ type: 'devserver.status', status });
  };
  const epochOf = (projectId: string): string =>
    `${String(globalEpoch)}:${String(epochs.get(projectId) ?? 0)}`;

  /** `epoch` is taken when start is called, so a stop at any later point wins. */
  const create = async (projectId: string, epoch: string): Promise<DevServerStatus> => {
    await stopping.get(projectId);
    if (epochOf(projectId) !== epoch) return stoppedStatus(projectId);
    const existing = servers.get(projectId);
    if (existing !== undefined) return existing.start();
    const appRoot = join(await deps.projectRoot(projectId), ...PROJECT_LAYOUT.app);
    // A stop or a removal while the folder was being resolved wins: nothing is started.
    if (epochOf(projectId) !== epoch) return stoppedStatus(projectId);
    const commands = existsSync(join(appRoot, 'package.json'))
      ? commandsFor(appRoot)
      : ({
          code: 'app-missing',
          message: 'the project has no app/package.json',
          lastLines: [],
        } satisfies DevServerFailure);
    if ('code' in commands) {
      const failed: DevServerStatus = {
        ...stoppedStatus(projectId),
        state: 'failed',
        failure: commands,
      };
      failures.set(projectId, failed);
      emitStatus(failed);
      return failed;
    }
    failures.delete(projectId);
    const server = new DevServer({
      projectId,
      commands,
      ports,
      onStatus: emitStatus,
      onLog: (line) => {
        deps.emit({ type: 'devserver.log', projectId, ...line });
      },
      ...(deps.timing === undefined ? {} : { timing: deps.timing }),
      ...(deps.probe === undefined ? {} : { probe: deps.probe }),
      ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
      ...(deps.exposed === undefined ? {} : { exposed: deps.exposed }),
    });
    servers.set(projectId, server);
    return server.start();
  };

  const stopServer = async (projectId: string, server: DevServer): Promise<DevServerStatus> => {
    const stopped = server.stop();
    stopping.set(projectId, stopped);
    try {
      return await stopped;
    } finally {
      if (stopping.get(projectId) === stopped) stopping.delete(projectId);
    }
  };

  return {
    start(projectId) {
      const joined = pending.get(projectId);
      if (joined !== undefined) return joined;
      const started = create(projectId, epochOf(projectId)).finally(() => {
        if (pending.get(projectId) === started) pending.delete(projectId);
      });
      pending.set(projectId, started);
      return started;
    },

    async stop(projectId) {
      epochs.set(projectId, (epochs.get(projectId) ?? 0) + 1);
      failures.delete(projectId);
      const server = servers.get(projectId);
      if (server === undefined) return stoppedStatus(projectId);
      servers.delete(projectId);
      return stopServer(projectId, server);
    },

    status(projectId) {
      return (
        servers.get(projectId)?.status() ?? failures.get(projectId) ?? stoppedStatus(projectId)
      );
    },

    async stopAll() {
      globalEpoch++;
      const all = [...servers.entries()];
      servers.clear();
      failures.clear();
      await Promise.allSettled(all.map(([projectId, server]) => stopServer(projectId, server)));
    },
  };
}
