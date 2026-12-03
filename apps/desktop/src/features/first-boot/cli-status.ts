import type { ProviderDetection } from '@frisket/contracts';

/**
 * What first boot shows for the CLI, from the real detection result:
 * - `missing`: not installed (or not reported at all),
 * - `outdated`: installed but reporting a problem, such as a version below the supported one,
 * - `signed-out`: installed and definitely not signed in,
 * - `login-unknown`: installed, but it could not say whether it is signed in,
 * - `ready`: installed, no problems, signed in.
 */
export type CliStatus = 'missing' | 'outdated' | 'signed-out' | 'login-unknown' | 'ready';

export function cliStatus(detection: ProviderDetection | undefined): CliStatus {
  if (detection?.installed !== true) return 'missing';
  if (detection.problems.length > 0) return 'outdated';
  if (detection.auth === 'logged-out') return 'signed-out';
  if (detection.auth === 'unknown') return 'login-unknown';
  return 'ready';
}

/** Whether the person can go on from this status. A login nobody can confirm does not block. */
export function canContinue(status: CliStatus): boolean {
  return status === 'ready' || status === 'login-unknown';
}
