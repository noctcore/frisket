import type { PathOverrideIssue, PermissionMode } from '@frisket/contracts';

/** Each permission mode in plain words: what runs on its own and what waits for a yes. */
export const PERMISSION_COPY: Record<PermissionMode, { label: string; description: string }> = {
  'always-ask': {
    label: 'Ask before every change',
    description: 'Every file edit and every command waits for your yes.',
  },
  'ask-before-shell': {
    label: 'Ask before commands',
    description:
      'Edits inside the project come to you as proposals. Installs, builds and git commands wait for your yes.',
  },
  'trust-project': {
    label: 'Trust this project',
    description:
      'Edits and commands inside the project folder run without asking. Anything outside it still asks.',
  },
};

export const PERMISSION_ORDER: readonly PermissionMode[] = [
  'always-ask',
  'ask-before-shell',
  'trust-project',
];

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
