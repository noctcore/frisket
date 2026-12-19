import type { ProviderDetection } from '@frisket/contracts';

import { cliProblems } from '../features/first-boot/detection.ts';

/**
 * The part of the settings the boot decision reads. The full `Settings` from the settings store
 * fits it; `onboarded` stays false until onboarding is finished, and a saved projects folder is
 * required either way (new projects have nowhere to go without one).
 */
export interface BootSettings {
  readonly onboarded: boolean;
  readonly projectsFolder: string | null;
  readonly defaultProviderId: string;
}

export interface BootInput {
  /** What `providers.detect` found, or null when detection failed (the sidecar is unreachable). */
  readonly providers: readonly ProviderDetection[] | null;
  /** The saved settings, or null when there are none yet. */
  readonly settings: BootSettings | null;
}

/** The four states the app can start in, in the order they are checked. */
export type BootState = 'cli-missing' | 'signed-out' | 'not-onboarded' | 'ready';

export const BOOT_ROUTES = {
  'cli-missing': '/first-boot',
  'signed-out': '/first-boot',
  'not-onboarded': '/onboarding',
  ready: '/home',
} as const satisfies Record<BootState, string>;

export type BootRoute = (typeof BOOT_ROUTES)[BootState];

/** Used when there are no settings yet to name the provider. */
export const FALLBACK_PROVIDER_ID = 'claude';

/**
 * Where the app starts. The CLI comes first: without a usable one nothing else works, so first
 * boot shows the fix. A CLI that is missing, failed detection, or reports a problem other than
 * its login (such as a version below the supported one) counts as missing. The login is read
 * from `auth`, not from the problems (see `cliProblems`). Only a definite `logged-out` blocks on
 * sign-in; `unknown` lets the person through, since a CLI that cannot report its login should not
 * lock them out. Then settings: none, or onboarding not finished, means onboarding has not run.
 */
export function bootState({ providers, settings }: BootInput): BootState {
  const providerId = settings?.defaultProviderId ?? FALLBACK_PROVIDER_ID;
  const cli = providers?.find((detection) => detection.providerId === providerId);
  if (cli === undefined || !cli.installed || cliProblems(cli).length > 0) return 'cli-missing';
  if (cli.auth === 'logged-out') return 'signed-out';
  if (settings?.onboarded !== true || settings.projectsFolder === null) return 'not-onboarded';
  return 'ready';
}

export function bootRoute(input: BootInput): BootRoute {
  return BOOT_ROUTES[bootState(input)];
}
