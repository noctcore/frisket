import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { DevServerFailure, DevServerStatus, SidecarEvent } from '@frisket/contracts';
import { PROJECT_LAYOUT } from '@frisket/core';
import { buildSubprocessEnv } from '@frisket/providers';

import {
  DevServer,
  type DevServerCommands,
  type DevServerOptions,
  type DevServerTiming,
} from './dev-server.ts';
import { LOOPBACK_HOST } from './free-port.ts';
import { type PackageManager, resolvePackageManager } from './package-manager.ts';
import { createPortPool, type PortPool } from './port-pool.ts';

/** Variables a package manager reads for its registry, proxy and cache, passed to the install. */
const PACKAGE_MANAGER_ENV_PREFIXES = ['NPM_CONFIG_', 'PNPM_', 'COREPACK_'];

/**
 * The environment a dev server and its install run with: the agent CLI's allowlist (no unrelated
 * secrets), the package manager's own settings, no prompts and no colour codes in the log.
 */
export function devServerEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const passed: Record<string, string> = {};
  for (const [key, value] of Object.entries(parent)) {
    const upper = key.toUpperCase();
    if (value !== undefined && PACKAGE_MANAGER_ENV_PREFIXES.some((p) => upper.startsWith(p))) {
      passed[key] = value;
    }
  }
  return buildSubprocessEnv(parent, {
    overrides: {
      ...passed,
      COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      BROWSER: 'none',
    },
  });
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
): DevServerCommands {
  const run = (args: readonly string[]) => ({
    program: manager.program,
    args: [...manager.prefixArgs, ...args],
    cwd: appRoot,
    env,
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
  if (manager === null) {
    return {
      code: 'package-manager-missing',
      message:
        'pnpm was not found, and neither was corepack to run it. Install Node 22, which ships corepack, or pnpm.',
      lastLines: [],
    };
  }
  return templateCommands(appRoot, manager, devServerEnv(parentEnv));
}

/** Every project's dev server, by project id. Each project has at most one. */
export function createDevServers(deps: DevServersDeps): DevServers {
  const servers = new Map<string, DevServer>();
  const failures = new Map<string, DevServerStatus>();
  const ports = deps.ports ?? createPortPool();
  const commandsFor = deps.commandsFor ?? packageManagerCommands;
  const emitStatus = (status: DevServerStatus): void => {
    deps.emit({ type: 'devserver.status', status });
  };

  return {
    async start(projectId) {
      const existing = servers.get(projectId);
      if (existing !== undefined) return existing.start();
      const appRoot = join(await deps.projectRoot(projectId), ...PROJECT_LAYOUT.app);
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
      });
      servers.set(projectId, server);
      return server.start();
    },

    async stop(projectId) {
      failures.delete(projectId);
      const server = servers.get(projectId);
      if (server === undefined) return stoppedStatus(projectId);
      servers.delete(projectId);
      return server.stop();
    },

    status(projectId) {
      return (
        servers.get(projectId)?.status() ?? failures.get(projectId) ?? stoppedStatus(projectId)
      );
    },

    async stopAll() {
      const all = [...servers.values()];
      servers.clear();
      failures.clear();
      await Promise.allSettled(all.map((server) => server.stop()));
    },
  };
}
