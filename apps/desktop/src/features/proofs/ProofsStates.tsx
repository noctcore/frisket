import type { DevServerStatus } from '@frisket/contracts';
import { CircleAlert, RotateCw } from 'lucide-react';

import { Button, ProgressBar } from '../../components/index.ts';
import { useScrolledToEnd } from './ProofsStates.hooks.ts';
import { asSentence, plainLogLine } from './log-text.ts';

/** What the starting state says for each step before the server answers. */
function phase(status: DevServerStatus | null): string {
  switch (status?.state) {
    case 'installing':
      return 'Installing the dependencies';
    case 'restarting':
      return `Restarting after a crash (attempt ${String(status.restarts)})`;
    case 'starting':
      return 'Starting the dev server';
    default:
      return 'Preparing the preview';
  }
}

export interface ProofsStartingProps {
  readonly status: DevServerStatus | null;
  /** The newest line the install or the server wrote, or null. */
  readonly lastLine: string | null;
}

/** One state for the whole canvas while the dev server installs or starts. */
export function ProofsStarting({ status, lastLine }: ProofsStartingProps) {
  return (
    <div className="grid min-h-80 place-items-center rounded-panel border border-line bg-surface p-6 shadow-panel">
      <div role="status" className="flex w-full max-w-md flex-col gap-3">
        <ProgressBar label={phase(status)} valueText="" />
        <p className="text-sm text-ink-2">
          The desktop, tablet and mobile proofs appear here once the page answers. The first start
          installs the dependencies, which can take a minute.
        </p>
        {lastLine === null ? null : (
          <p className="mono truncate text-ink-3" title={lastLine}>
            {plainLogLine(lastLine)}
          </p>
        )}
      </div>
    </div>
  );
}

export interface ProofsFailedProps {
  readonly title: string;
  readonly message: string;
  /** The last lines of the install or server log, oldest first. */
  readonly lines: readonly string[];
  readonly onRestart: () => void;
}

/** One failure state for the whole canvas, with the log tail and a way to start again. */
export function ProofsFailed({ title, message, lines, onRestart }: ProofsFailedProps) {
  const log = lines.map(plainLogLine).join('\n');
  const logRef = useScrolledToEnd(log);
  const hint =
    lines.length === 0
      ? ''
      : ' The log below usually names the cause; you can ask the agent to fix it, then start again.';
  return (
    <section
      role="alert"
      aria-label={title}
      className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-5 shadow-panel"
    >
      <header className="flex flex-wrap items-start gap-3">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-fail" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-md font-semibold text-ink">{title}</h2>
          <p className="max-w-prose text-sm text-ink-2">
            {asSentence(message)}
            {hint}
          </p>
        </div>
        <Button variant="secondary" size="sm" icon={<RotateCw />} onClick={onRestart}>
          Start again
        </Button>
      </header>
      {lines.length === 0 ? null : (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-sm font-medium text-ink">Last lines of the log</h3>
          <pre
            ref={logRef}
            tabIndex={0}
            aria-label="Log tail"
            className="mono max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-node border border-line bg-surface-2 p-3 leading-5 text-ink-2"
          >
            {log}
          </pre>
        </div>
      )}
    </section>
  );
}
