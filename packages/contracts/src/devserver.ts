import { z } from 'zod';

import { ProjectIdSchema } from './project-manifest.ts';

/**
 * A project's dev server, run and supervised by the sidecar. Every server listens on 127.0.0.1
 * only, on a port the sidecar picked. The lifecycle:
 *
 * - `installing`: the package manager installs the app's dependencies (first start only).
 * - `starting`: the server process runs and the sidecar waits for its first HTTP answer.
 * - `running`: `url` answers.
 * - `restarting`: the server crashed and waits out its backoff before the next start.
 * - `failed`: install failed, or the server kept crashing past the restart budget; `failure`
 *   says why and carries the last log lines.
 * - `stopped`: never started, or stopped by `devserver.stop`, a project removal or shutdown.
 */
export const DevServerStateSchema = z.enum([
  'installing',
  'starting',
  'running',
  'restarting',
  'failed',
  'stopped',
]);
export type DevServerState = z.infer<typeof DevServerStateSchema>;

/** How the sidecar runs the template's package manager. */
export const PackageManagerRunnerSchema = z.enum([
  /** `pnpm` on the PATH. */
  'pnpm',
  /** `corepack pnpm`, which ships with Node and fetches the version the template pins. */
  'corepack',
]);
export type PackageManagerRunner = z.infer<typeof PackageManagerRunnerSchema>;

export const DevServerFailureCodeSchema = z.enum([
  /** Neither `pnpm` nor `corepack` is on the PATH. */
  'package-manager-missing',
  /** The project has no `app/package.json` to run. */
  'app-missing',
  /** The dependency install exited with an error or ran past its time limit. */
  'install-failed',
  /** The server kept crashing (or never answered) past the restart budget. */
  'crashed',
  /** No free loopback port could be bound. */
  'port-unavailable',
  /**
   * The server also answered on one of the machine's network addresses (a config or plugin
   * changed its host), so it was stopped.
   */
  'not-loopback',
]);
export type DevServerFailureCode = z.infer<typeof DevServerFailureCodeSchema>;

/** The most log lines a failure or the log buffer carries. */
export const DEV_SERVER_LAST_LINES = 50;

export const DevServerFailureSchema = z.object({
  code: DevServerFailureCodeSchema,
  message: z.string(),
  /** The last lines the install or the server wrote, oldest first. */
  lastLines: z.array(z.string()).max(DEV_SERVER_LAST_LINES),
});
export type DevServerFailure = z.infer<typeof DevServerFailureSchema>;

export const DevServerStatusSchema = z.object({
  projectId: ProjectIdSchema,
  state: DevServerStateSchema,
  /** `http://127.0.0.1:<port>/` once a port is picked, else null. */
  url: z.string().nullable(),
  port: z.number().int().min(1).max(65_535).nullable(),
  /**
   * How many times the server restarted since it last ran stably, at most the restart budget:
   * the crash after the last allowed restart reports `failed` instead of counting.
   */
  restarts: z.number().int().min(0),
  packageManager: PackageManagerRunnerSchema.nullable(),
  /** Set when `state` is `failed`. */
  failure: DevServerFailureSchema.nullable(),
});
export type DevServerStatus = z.infer<typeof DevServerStatusSchema>;

export const DevServerRefParamsSchema = z.object({ projectId: ProjectIdSchema });

/**
 * `devserver.start` returns at once with the current status: installing and starting can take
 * longer than a request may wait, so progress arrives as `devserver.status` events. Starting a
 * server that is already installing, starting or running changes nothing.
 */
export const DevServerStartResultSchema = z.object({ status: DevServerStatusSchema });
/** `devserver.stop` resolves once the whole process tree is gone. */
export const DevServerStopResultSchema = z.object({ status: DevServerStatusSchema });
export const DevServerStatusResultSchema = z.object({ status: DevServerStatusSchema });

export const DevServerLogPhaseSchema = z.enum(['install', 'server']);

/** One line the install or the server wrote. */
export const DevServerLogEventSchema = z.object({
  type: z.literal('devserver.log'),
  projectId: ProjectIdSchema,
  phase: DevServerLogPhaseSchema,
  stream: z.enum(['stdout', 'stderr']),
  line: z.string(),
});

/** Sent on every state change, including the install progress (`installing`, then `starting`). */
export const DevServerStatusEventSchema = z.object({
  type: z.literal('devserver.status'),
  status: DevServerStatusSchema,
});
