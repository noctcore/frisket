import type { ProviderDetection } from '@frisket/contracts';
import { Info, LoaderCircle, SquareTerminal } from 'lucide-react';
import type { ReactNode } from 'react';

import { StatusPill } from '../../components/index.ts';
import type { CliStatus } from './cli-status.ts';

export interface CliCardProps {
  /** Null while detection runs. */
  readonly status: CliStatus | null;
  readonly detection: ProviderDetection | undefined;
  /** The next step for the status, under the facts. */
  readonly children?: ReactNode;
  /** A narrow column (the settings aside): the description goes under the header row. */
  readonly compact?: boolean;
}

/** A neutral pill for states that are not pass, warn or fail. Icon plus word, never colour alone. */
function NeutralPill({ icon, children }: { readonly icon: ReactNode; readonly children: string }) {
  return (
    <span className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-pill bg-surface-3 px-2 text-sm font-medium text-ink-2 forced-colors:border forced-colors:border-[CanvasText] [&_svg]:size-3.5">
      {icon}
      {children}
    </span>
  );
}

function statusPill(status: CliStatus | null): ReactNode {
  switch (status) {
    case null:
      return (
        <NeutralPill icon={<LoaderCircle aria-hidden="true" className="animate-spin" />}>
          Checking
        </NeutralPill>
      );
    case 'missing':
      return <StatusPill tone="fail">Not installed</StatusPill>;
    case 'outdated':
      return <StatusPill tone="warn">Update needed</StatusPill>;
    case 'signed-out':
      return <StatusPill tone="warn">Not signed in</StatusPill>;
    case 'login-unknown':
      return <NeutralPill icon={<Info aria-hidden="true" />}>Login not confirmed</NeutralPill>;
    case 'ready':
      return <StatusPill tone="pass">Ready</StatusPill>;
  }
}

function loginText(detection: ProviderDetection): string {
  if (detection.auth === 'logged-in') {
    return detection.authMethod === undefined ? 'signed in' : `signed in, ${detection.authMethod}`;
  }
  return detection.auth === 'logged-out' ? 'not signed in' : 'could not tell';
}

/**
 * The Claude CLI, as detected: what it is for, its state as an icon and a word, the facts in mono,
 * and the next step. The card stays neutral in every state; only the status pill carries colour,
 * so nothing competes with the one primary action below it.
 */
export function CliCard({ status, detection, children, compact = false }: CliCardProps) {
  const facts =
    detection?.installed !== true ? null : (
      <dl
        className={
          compact
            ? 'mono grid grid-cols-1 [&_dd+dt]:mt-2'
            : 'mono grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1'
        }
      >
        <dt className="text-ink-2">Path</dt>
        <dd
          className={compact ? 'break-all text-ink' : 'truncate text-ink'}
          title={detection.executablePath}
        >
          {detection.executablePath ?? 'on PATH'}
        </dd>
        <dt className="text-ink-2">Version</dt>
        <dd className="text-ink">{detection.version ?? 'unknown'}</dd>
        <dt className="text-ink-2">Login</dt>
        <dd className="text-ink">{loginText(detection)}</dd>
      </dl>
    );
  const description = (
    <p className="text-sm text-ink-2">
      Runs every prompt through your own <code>claude</code> command and its login. No API key
      needed.
    </p>
  );
  return (
    <section
      aria-labelledby="cli-card-title"
      className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 shadow-panel"
    >
      <header className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-node-sm border border-line bg-surface-2 text-ink-2 [&_svg]:size-[18px]"
        >
          <SquareTerminal />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="cli-card-title" className="text-md font-semibold text-ink">
            Claude CLI
          </h2>
          {compact ? null : description}
        </div>
        <div className="shrink-0" role="status">
          {statusPill(status)}
        </div>
      </header>
      {compact ? description : null}
      {facts}
      {children === undefined || children === null ? null : (
        <div className="border-t border-line pt-4">{children}</div>
      )}
    </section>
  );
}
