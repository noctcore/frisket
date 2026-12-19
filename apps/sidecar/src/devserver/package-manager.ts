import type { PackageManagerRunner } from '@frisket/contracts';
import { findExecutable } from '@frisket/providers';

/** How to run the template's package manager: a program and the arguments before pnpm's own. */
export interface PackageManager {
  readonly runner: PackageManagerRunner;
  readonly program: string;
  readonly prefixArgs: readonly string[];
}

export interface ResolvePackageManagerOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly find?: typeof findExecutable;
}

/**
 * Find a way to run pnpm, the package manager every template names. First boot checks only the
 * agent CLI, Node, Bun and Git, so pnpm may be missing: `pnpm` on the PATH wins, else
 * `corepack pnpm` (corepack ships with Node 20 and 22 and fetches the exact pnpm the template's
 * `packageManager` field pins). Null when neither is found.
 */
export function resolvePackageManager(
  options: ResolvePackageManagerOptions = {},
): PackageManager | null {
  const find = options.find ?? findExecutable;
  const lookup = {
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.platform === undefined ? {} : { platform: options.platform }),
  };
  const pnpm = find('pnpm', lookup);
  if (pnpm !== null) return { runner: 'pnpm', program: pnpm, prefixArgs: [] };
  const corepack = find('corepack', lookup);
  if (corepack !== null) return { runner: 'corepack', program: corepack, prefixArgs: ['pnpm'] };
  return null;
}
