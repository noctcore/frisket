import { ExternalLink } from 'lucide-react';

import { SegmentedControl } from '../../components/index.ts';
import type { CliStatus } from './cli-status.ts';
import { CommandLine } from './CommandLine.tsx';
import {
  type DesktopOs,
  INSTALL_COMMANDS,
  OS_LABELS,
  SIGN_IN_COMMAND,
  UPDATE_COMMAND,
} from './install-commands.ts';

export interface NextStepProps {
  readonly status: CliStatus;
  /** The version the CLI reported, if it could be read. */
  readonly version: string | undefined;
  readonly os: DesktopOs;
  readonly onOsChange: (os: DesktopOs) => void;
  readonly onCopy: (command: string) => void;
  readonly onOpenLoginDoc: () => void;
  /** Opens Settings at the CLI path, for a claude installed where Frisket does not look. */
  readonly onSetPath?: (() => void) | undefined;
}

const OS_OPTIONS = (['macos', 'windows', 'linux'] as const).map((value) => ({
  value,
  label: OS_LABELS[value],
}));

/** What to do about the CLI's state: one short instruction and the command that does it. */
export function NextStep({
  status,
  version,
  os,
  onOsChange,
  onCopy,
  onOpenLoginDoc,
  onSetPath,
}: NextStepProps) {
  if (status === 'missing') {
    const { shell, command } = INSTALL_COMMANDS[os];
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink">
            Install it from {shell} with Anthropic&apos;s installer, then check again.
          </p>
          <SegmentedControl
            label="Your system"
            size="sm"
            options={OS_OPTIONS}
            value={os}
            onChange={onOsChange}
          />
        </div>
        <CommandLine command={command} onCopy={onCopy} />
        {onSetPath === undefined ? null : (
          <p className="text-sm text-ink-2">
            Already installed somewhere else?{' '}
            <button
              type="button"
              onClick={onSetPath}
              className="focus-ring rounded-[2px] font-medium text-ink underline decoration-ink-3 underline-offset-2 hover:decoration-ink"
            >
              Set its path in Settings
            </button>
          </p>
        )}
      </div>
    );
  }
  if (status === 'outdated') {
    // A fixed sentence: the CLI's own problem text can carry a raw process error with a home path.
    const found =
      version === undefined
        ? 'Frisket could not read the version of this claude. Update it; if that does not help, reinstall it.'
        : `This claude is version ${version}, older than Frisket supports.`;
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-ink">{found}</p>
        <p className="text-sm text-ink">Run this in a terminal, then check again.</p>
        <CommandLine command={UPDATE_COMMAND} onCopy={onCopy} />
      </div>
    );
  }
  if (status === 'signed-out') {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-ink">
          Run it once in a terminal and sign in with your Claude account, then check again. Frisket
          uses the login the CLI keeps and never sees your password.
        </p>
        <CommandLine command={SIGN_IN_COMMAND} onCopy={onCopy} />
        <p className="text-sm text-ink-2">
          <button
            type="button"
            onClick={onOpenLoginDoc}
            className="focus-ring rounded-[2px] font-medium text-ink underline decoration-ink-3 underline-offset-2 hover:decoration-ink"
          >
            How Frisket uses your Claude login
            <ExternalLink aria-hidden="true" className="ml-1 inline size-3.5 align-[-2px]" />
            <span className="sr-only"> (opens in your browser)</span>
          </button>
        </p>
      </div>
    );
  }
  if (status === 'login-unknown') {
    return (
      <p className="text-sm text-ink">
        The CLI did not say whether it is signed in. You can continue; if a prompt fails, run{' '}
        <code>claude</code> in a terminal to sign in.
      </p>
    );
  }
  return null;
}
