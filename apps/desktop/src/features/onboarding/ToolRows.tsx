import type { ToolDetection } from '@frisket/contracts';
import { LoaderCircle } from 'lucide-react';

import { SegmentedControl, StatusPill } from '../../components/index.ts';
import { CommandLine } from '../first-boot/CommandLine.tsx';
import { type DesktopOs, OS_LABELS } from '../first-boot/install-commands.ts';
import { TOOL_ORDER, TOOLS } from './tool-fixes.ts';
import type { ToolchainState } from './OnboardingChecks.hooks.ts';

export interface ToolRowsProps {
  readonly state: ToolchainState;
  readonly os: DesktopOs;
  readonly onOsChange: (os: DesktopOs) => void;
  readonly onCopy: (command: string) => void;
}

const OS_OPTIONS = (['macos', 'windows', 'linux'] as const).map((value) => ({
  value,
  label: OS_LABELS[value],
}));

function ToolRow({
  tool,
  os,
  onCopy,
}: {
  readonly tool: ToolDetection;
  readonly os: DesktopOs;
  readonly onCopy: (command: string) => void;
}) {
  const info = TOOLS[tool.toolId];
  const command = info.install[os];
  return (
    <li className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium text-ink">{tool.displayName}</span>
          <span className="max-w-prose text-sm text-ink-2">{info.purpose}</span>
        </div>
        {tool.installed ? (
          <StatusPill tone="pass" className="shrink-0">
            {tool.version === undefined ? 'Found' : `Found ${tool.version}`}
          </StatusPill>
        ) : (
          <StatusPill tone="warn" className="shrink-0">
            {info.needed ? 'Needed' : 'Not found'}
          </StatusPill>
        )}
      </div>
      {tool.installed ? null : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-ink">
            {command === null
              ? info.downloadHint
              : `Run this in ${os === 'windows' ? 'PowerShell' : 'a terminal'}, then check again.`}
          </p>
          {command === null ? null : <CommandLine command={command} onCopy={onCopy} />}
        </div>
      )}
    </li>
  );
}

/**
 * Node, Bun and Git, as found on this computer, each with the command that installs it when it
 * is missing. None of them blocks setup: a missing one is a warning with its fix, and the one
 * Frisket cannot work without (Git) says so.
 */
export function ToolRows({ state, os, onOsChange, onCopy }: ToolRowsProps) {
  const tools =
    state.status === 'ready'
      ? TOOL_ORDER.flatMap((id) => state.tools.filter((tool) => tool.toolId === id))
      : [];
  const rows = tools.map((tool) => (
    <ToolRow key={tool.toolId} tool={tool} os={os} onCopy={onCopy} />
  ));
  const anyMissing = tools.some((tool) => !tool.installed);
  return (
    <section
      aria-labelledby="tools-title"
      className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 shadow-panel"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="tools-title" className="text-md font-semibold text-ink">
          Tools projects use
        </h2>
        {anyMissing ? (
          <SegmentedControl
            label="Install steps for"
            size="sm"
            options={OS_OPTIONS}
            value={os}
            onChange={onOsChange}
          />
        ) : null}
      </header>
      {state.status === 'loading' ? (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-2">
          <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
          Looking for Node, Bun and Git
        </p>
      ) : state.status === 'failed' ? (
        <p role="alert" className="text-sm text-ink">
          Frisket could not look for these tools. Check again; you can continue without it.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">{rows}</ul>
      )}
    </section>
  );
}
