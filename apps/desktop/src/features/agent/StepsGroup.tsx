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

import { cx } from '../../components/cx.ts';
import type { ToolBlock } from '../../lib/session-state.ts';
import { CODE_TEXT, CodeFrame } from './CodeFrame.tsx';
import { useExpanded } from './PermissionPreview.hooks.ts';
import { stepError, stepInput, stepOutput, stepTarget } from './steps.ts';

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

const CHEVRON = 'size-3.5 shrink-0 text-ink-3 transition-transform duration-150';

/** One side of a step's details; it scrolls within a fixed height, so it takes focus. */
function Detail({
  label,
  name,
  text,
}: {
  readonly label: string;
  readonly name: string;
  readonly text: string;
}) {
  return (
    <CodeFrame label={label}>
      <pre
        dir="ltr"
        tabIndex={0}
        role="region"
        aria-label={name}
        className={cx(CODE_TEXT, 'focus-ring focus-inset max-h-60 overflow-y-auto')}
      >
        {text}
      </pre>
    </CodeFrame>
  );
}

/** A step's input and what it gave back, each in a code frame; plain text, never markup. */
function StepDetails({
  tool,
  input,
  output,
}: {
  readonly tool: string;
  readonly input: string;
  readonly output: string | null;
}) {
  return (
    <div className="flex flex-col gap-2 pt-1 pb-2">
      {input.length === 0 ? null : <Detail label="Input" name={`${tool} input`} text={input} />}
      {output === null ? null : <Detail label="Result" name={`${tool} result`} text={output} />}
    </div>
  );
}

function StepRow({
  step,
  cwd,
  live,
  detailsId,
}: {
  readonly step: ToolBlock;
  readonly cwd: string | null;
  readonly live: boolean;
  readonly detailsId: string;
}) {
  const { open, toggle } = useExpanded();
  const failed = step.result?.isError === true;
  const working = live && step.result === null;
  const Icon = failed ? CircleX : working ? LoaderCircle : (TOOL_ICONS[step.toolName] ?? Wrench);
  const target = stepTarget(step.input, cwd);
  const reason = stepError(step);
  const input = stepInput(step);
  const output = stepOutput(step);
  const expandable = input.length > 0 || output !== null;
  const line = (
    <>
      <Icon
        aria-hidden="true"
        className={cx(
          'mt-[3px] size-3.5 shrink-0',
          failed ? 'text-fail' : 'text-ink-3',
          working && 'animate-spin',
        )}
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 text-sm text-ink-2">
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
      {expandable ? (
        <ChevronRight aria-hidden="true" className={cx(CHEVRON, 'mt-[3px]', open && 'rotate-90')} />
      ) : null}
    </>
  );
  const rowClass =
    'flex min-h-8 w-full min-w-0 items-start gap-2 rounded-ctl px-2 py-1.5 text-left';
  return (
    <li className="min-w-0">
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={toggle}
          className={cx(rowClass, 'press focus-ring focus-inset hover:bg-surface-2')}
        >
          {line}
        </button>
      ) : (
        <div className={rowClass}>{line}</div>
      )}
      {reason === null ? null : (
        <div
          role="region"
          aria-label={`Why ${step.toolName} failed`}
          tabIndex={0}
          className="focus-ring mono mx-2 mb-1.5 ml-[30px] max-h-40 overflow-y-auto rounded-ctl wrap-anywhere whitespace-pre-wrap text-ink-3"
        >
          {reason}
        </div>
      )}
      {expandable ? (
        <div id={detailsId} hidden={!open} className="mr-2 ml-[30px]">
          {open ? <StepDetails tool={step.toolName} input={input} output={output} /> : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * A run of tool calls in a turn, collapsed to one line that names the step in progress. Opened,
 * each step is a row that opens in turn to show its input and what it gave back; a failed step
 * shows why right under its row.
 */
export function StepsGroup({ steps, cwd, live, open, onToggle, listId }: StepsGroupProps) {
  const current = live ? steps.findLast((step) => step.result === null) : undefined;
  const failures = steps.filter((step) => step.result?.isError === true).length;
  const summary =
    current === undefined
      ? 'Steps'
      : `Working: ${current.toolName} ${stepTarget(current.input, cwd)}`.trim();
  const rows = steps.map((step) => (
    <StepRow
      key={step.toolUseId}
      step={step}
      cwd={cwd}
      live={live}
      detailsId={`${listId}-${step.toolUseId.replaceAll(/[^\w-]/g, '-')}`}
    />
  ));
  return (
    <div className="code-frame min-w-0 rounded-node border border-line bg-surface">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className="press focus-ring flex min-h-9 w-full items-center gap-2 rounded-node px-3 py-1.5 text-left text-sm text-ink-2 hover:text-ink"
      >
        <ChevronRight aria-hidden="true" className={cx(CHEVRON, open && 'rotate-90')} />
        {current === undefined ? null : (
          <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{summary}</span>{' '}
        {failures === 0 ? null : (
          <span className="shrink-0 text-fail">{`${String(failures)} failed`}</span>
        )}{' '}
        <span className="mono shrink-0 text-ink-3">{steps.length}</span>
      </button>
      <ol id={listId} hidden={!open} className="border-t border-line p-1">
        {rows}
      </ol>
    </div>
  );
}
