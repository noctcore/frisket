import type { PathOverrideIssue, PermissionMode, ProposalMode } from '@frisket/contracts';

import type { DesktopOs } from '../first-boot/install-commands.ts';

/** Each permission mode in plain words: what runs on its own and what waits for a yes. */
export const PERMISSION_COPY: Record<PermissionMode, { label: string; description: string }> = {
  'always-ask': {
    label: 'Ask before every change',
    description:
      'Every file edit and every command waits for your yes, and each yes covers one step.',
  },
  'ask-before-shell': {
    label: 'Ask before commands',
    description:
      "Edits to the site's source (src, public and index.html) run and come to you as proposals. Everything else waits for your yes: other files, config and tooling, installs, builds and git.",
  },
  'trust-project': {
    label: 'Trust this project',
    description:
      "Edits to the site's source (src, public and index.html) run, and so do reads and a few commands that only read files in the project. Everything else asks: other files, config and tooling, commands that change files, installs, builds, git and web requests.",
  },
  'dont-ask': {
    label: "Don't ask",
    description:
      "Every edit and command runs without asking, also outside the project folder. Only a file edit into the project's .git or .frisket folder still asks; commands are not checked.",
  },
};

/** The short name of each mode, for the composer's mode menu. */
export const PERMISSION_SHORT: Record<PermissionMode, string> = {
  'always-ask': 'Ask every change',
  'ask-before-shell': 'Ask for commands',
  'trust-project': 'Trust project',
  'dont-ask': "Don't ask",
};

export const PERMISSION_ORDER: readonly PermissionMode[] = [
  'always-ask',
  'ask-before-shell',
  'trust-project',
  'dont-ask',
];

/** Each proposal mode in plain words: whether a change waits for review before it is committed. */
export const PROPOSAL_MODE_COPY: Record<ProposalMode, { label: string; description: string }> = {
  'propose-first': {
    label: 'Propose first',
    description:
      'The change waits as a proposal with its diff. The proofs show it, and nothing is committed until you apply it.',
  },
  'apply-directly': {
    label: 'Apply directly',
    description:
      'The change is committed as soon as the turn ends. If the commit is refused, it waits as a proposal instead.',
  },
};

export const PROPOSAL_MODE_ORDER: readonly ProposalMode[] = ['propose-first', 'apply-directly'];

/** Why a Claude CLI path was not used, said so the person knows what to change. */
export const PATH_ISSUE_COPY: Record<PathOverrideIssue, string> = {
  'not-absolute': 'That is not a full path. Give the whole path, starting at the root of the disk.',
  'not-found': 'Nothing is at that path.',
  'not-a-file': 'That path is a folder, not the claude program.',
  'not-executable': 'That file is not allowed to run. Make it executable or pick another file.',
  'network-path':
    'That path is on a network location. Frisket only runs claude from a disk on this computer.',
  'env-override':
    'FRISKET_CLAUDE_PATH is set where Frisket started, so it decides which claude runs and this path is ignored.',
};

/** On Windows a file is also refused for a percent sign in its path or an extension it cannot run. */
const WINDOWS_NOT_EXECUTABLE =
  'Windows cannot run that file. Pick a .exe, .cmd, .bat or .com file with no percent sign (%) in its path.';

/** On Windows a file is also refused when its real location cannot be read, not only on a share. */
const WINDOWS_NETWORK_PATH =
  'Frisket cannot confirm that file is on a disk of this computer (a network share, a mapped drive, or a drive whose real location cannot be read). Put claude on a local disk such as C: and pick it there.';

const WINDOWS_COPY: Partial<Record<PathOverrideIssue, string>> = {
  'not-executable': WINDOWS_NOT_EXECUTABLE,
  'network-path': WINDOWS_NETWORK_PATH,
};

/** The reason for `issue` on the system Frisket runs on. */
export function pathIssueCopy(issue: PathOverrideIssue, os: DesktopOs): string {
  return (os === 'windows' ? WINDOWS_COPY[issue] : undefined) ?? PATH_ISSUE_COPY[issue];
}
