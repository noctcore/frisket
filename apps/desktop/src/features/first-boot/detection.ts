import type { ProviderDetection } from '@frisket/contracts';

/**
 * The problems a detection reports besides its login state. The detector always adds one
 * problem for a login that is not `logged-in` (signed out, or unreadable), after any version
 * problem, and `auth` already says which. So the login state is read from `auth`, and only what
 * is left (a CLI too old, a version it could not read) blocks as a CLI problem. The tests feed
 * this the real detector's output (fixtures/claude-detections.json, checked against the detector
 * in the providers package), so a change to that order fails there first.
 */
export function cliProblems(detection: ProviderDetection): readonly string[] {
  return detection.auth === 'logged-in' ? detection.problems : detection.problems.slice(0, -1);
}
