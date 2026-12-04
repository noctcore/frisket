import { ChevronDown, FileMinus, FilePen, FilePlus } from 'lucide-react';

import type { FileEdit } from '../../lib/session-state.ts';
import { stepTarget, touchedFiles } from './steps.ts';

interface Operation {
  readonly word: string;
  readonly icon: typeof FilePen;
}

const UNKNOWN: Operation = { word: 'Touched', icon: FilePen };

const OPERATIONS: Readonly<Record<string, Operation | undefined>> = {
  create: { word: 'Created', icon: FilePlus },
  modify: { word: 'Changed', icon: FilePen },
  delete: { word: 'Deleted', icon: FileMinus },
};

export interface ChangesPillProps {
  readonly edits: readonly FileEdit[];
  readonly cwd: string | null;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly listId: string;
}

/** The files a turn touched, collapsed to one pill with a count. */
export function ChangesPill({ edits, cwd, open, onToggle, listId }: ChangesPillProps) {
  const files = touchedFiles(edits);
  if (files.length === 0) return null;
  const rows = files.map(({ path, operation }) => {
    const { word, icon: Icon } = OPERATIONS[operation] ?? UNKNOWN;
    return (
      <li key={path} className="flex min-w-0 items-start gap-2 text-sm text-ink-2">
        <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0">{word}</span>{' '}
          <span title={path} className="mono min-w-0 truncate">
            {stepTarget({ path }, cwd)}
          </span>
        </span>
      </li>
    );
  });
  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={onToggle}
        className="press focus-ring inline-flex h-8 items-center gap-2 rounded-pill border border-line-2 bg-surface pl-3.5 pr-2.5 text-sm font-medium text-ink hover:bg-surface-2"
      >
        Changes
        <span className="mono grid h-5 min-w-5 place-items-center rounded-pill bg-surface-3 px-1.5 text-xs text-ink-2">
          {files.length}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={open ? 'size-3.5 rotate-180 text-ink-3' : 'size-3.5 text-ink-3'}
        />
      </button>
      <ul id={listId} hidden={!open} className="w-full space-y-1 pl-1">
        {rows}
      </ul>
    </div>
  );
}
