import {
  hasHiddenCharacters,
  type PermissionMode,
  type PermissionPreview,
} from '@frisket/contracts';

import { shellStaysInside } from './shell-scope.ts';

/**
 * What a tool call does, as its provider reports it: edits a file, only reads files, runs a
 * shell command, or anything else (fetching a page, starting a subagent, a tool the provider
 * does not know).
 */
export type PermissionAction = 'edit-file' | 'read-file' | 'run-command' | 'other';

/** The parts of a permission request the mode is judged on. */
export interface PolicyRequest {
  readonly action?: PermissionAction;
  /** The paths the call names. By the time the policy runs, all lie inside the project. */
  readonly paths: readonly string[];
  /** The full, uncut preview: the shell command a `run-command` call would run. */
  readonly preview?: PermissionPreview;
}

/**
 * True when the session's mode lets a tool call run without asking. The broker calls it only
 * for a call that names nothing outside the project (unless the mode is `dont-ask`) and nothing
 * in its `.git` or `.frisket` folder, so those checks hold in every mode. Anything the policy
 * cannot place asks.
 *
 * - `always-ask`: nothing runs without asking.
 * - `ask-before-shell`: a file edit naming its paths runs; it still ends as a proposal. The
 *   broker lets it through only when it stays in the site's source (see `editStaysInSource`).
 * - `trust-project`: also a read-only file tool naming its paths, and one plain read-only shell
 *   command whose paths stay inside the project (see `shellPaths`; the broker also follows their
 *   links). A command left running in the background asks.
 * - `dont-ask`: everything runs.
 */
export function runsWithoutAsking(
  mode: PermissionMode,
  request: PolicyRequest,
  projectPath: string,
): boolean {
  if (mode === 'dont-ask') return true;
  if (mode === 'always-ask') return false;
  const action = request.action ?? 'other';
  // A path that does not read as what it is never runs unseen.
  const namedPlainly = request.paths.length > 0 && !request.paths.some(hasHiddenCharacters);
  if (action === 'edit-file') return namedPlainly;
  if (mode === 'ask-before-shell') return false;
  if (action === 'read-file') return namedPlainly;
  if (action === 'run-command') {
    const preview = request.preview;
    return (
      preview?.kind === 'command' &&
      preview.background !== true &&
      shellStaysInside(preview.command, projectPath)
    );
  }
  return false;
}
