import {
  ChevronRight,
  CircleX,
  FilePen,
  FileText,
  Globe,
  LoaderCircle,
  type LucideIcon,
  Search,
  SquareTerminal,
  Wrench,
} from 'lucide-react';

import type { ToolBlock } from '../../lib/session-state.ts';
import { stepError, stepTarget } from './steps.ts';

const TOOL_ICONS: Record<string, LucideIcon> = {
  Read: FileText,
  Write: FilePen,
  Edit: FilePen,
  MultiEdit: FilePen,
  NotebookEdit: FilePen,
  Bash: SquareTerminal,
  Grep: Search,
  Glob: Search,
  WebFetch: Globe,
  WebSearch: Globe,
};

export interface StepsGroupProps {
  readonly steps: readonly ToolBlock[];
  readonly cwd: string | null;
  /** The turn is still running, so an unanswered step is in progress rather than unanswered. */
  readonly live: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly listId: string;
}

function StepRow({
  step,
  cwd,
  live,
}: {
  readonly step: ToolBlock;
  readonly cwd: string | null;
  readonly live: boolean;
}) {
  const failed = step.result?.isError === true;
  const working = live && step.result === null;
  const Icon = failed ? CircleX : working ? LoaderCircle : (TOOL_ICONS[step.toolName] ?? Wrench);
  const target = stepTarget(step.input, cwd);
  const reason = stepError(step);
  return (
    <li className="flex min-w-0 items-start gap-2 py-1">
      <Icon
        aria-hidden="true"
        className={
          failed
            ? 'mt-0.5 size-3.5 shrink-0 text-fail'
            : working
              ? 'mt-0.5 size-3.5 shrink-0 animate-spin text-ink-3'
              : 'mt-0.5 size-3.5 shrink-0 text-ink-3'
        }
      />
      <div className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1.5 text-sm text-ink-2">
          <span className="shrink-0 text-ink">{step.toolName}</span>{' '}
          {target.length === 0 ? null : (
            <span title={target} className="mono min-w-0 truncate text-ink-2">
              {target}
            </span>
          )}
          {failed ? (
            <>
              {' '}
              <span className="shrink-0 text-fail">failed</span>
            </>
          ) : null}
        </span>
        {reason === null ? null : (
          <div
            role="region"
            aria-label={`Why ${step.toolName} failed`}
            tabIndex={0}
            className="focus-ring mono mt-0.5 max-h-40 overflow-y-auto wrap-anywhere whitespace-pre-wrap rounded-node text-xs text-ink-3"
          >
            {reason}
          </div>
        )}
      </div>
    </li>
  );
}

/** A run of tool calls in a turn, collapsed to one line that names the step in progress. */
export function StepsGroup({ steps, cwd, live, open, onToggle, listId }: StepsGroupProps) {
  const current = live ? steps.findLast((step) => step.result === null) : undefined;
  const summary =
    current === undefined
      ? 'Steps'
      : `Working: ${current.toolName} ${stepTarget(current.input, cwd)}`.trim();
  const rows = steps.map((step) => (
    <StepRow key={step.toolUseId} step={step} cwd={cwd} live={live} />
  ));
  return (
    <div className="rounded-node border border-line bg-surface">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className="press focus-ring flex min-h-9 w-full items-center gap-2 rounded-node px-3 py-1.5 text-left text-sm text-ink-2 hover:text-ink"
      >
        <ChevronRight
          aria-hidden="true"
          className={open ? 'size-3.5 shrink-0 rotate-90' : 'size-3.5 shrink-0'}
        />
        {current === undefined ? null : (
          <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />
        )}
        <span className="min-w-0 flex-1 truncate">{summary}</span>{' '}
        <span className="mono shrink-0 text-ink-3">{steps.length}</span>
      </button>
      <ul id={listId} hidden={!open} className="border-t border-line px-3 py-1.5">
        {rows}
      </ul>
    </div>
  );
}
