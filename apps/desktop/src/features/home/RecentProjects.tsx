import type { ProjectEntry } from '@frisket/contracts';
import { Link } from '@tanstack/react-router';
import { FolderOpen, FolderX, RotateCw } from 'lucide-react';
import { useId } from 'react';

import { Button } from '../../components/index.ts';
import { STAGE_LABELS } from '../../app/stages.ts';
import { EMPTY_LINE, reasonText, updatedAgo } from './copy.ts';
import type { RecentProjects as RecentState } from './Home.hooks.ts';

export interface RecentProjectsProps {
  readonly recent: RecentState;
  readonly busy: boolean;
  readonly onReload: () => void;
  readonly onOpenSample: () => void;
  readonly sampleError: string | null;
  /** The clock, so the "updated" text is steady in tests. */
  readonly now: number;
}

function ProjectRow({ entry, now }: { readonly entry: ProjectEntry; readonly now: number }) {
  if (entry.status === 'unavailable') {
    return (
      <li className="flex items-start gap-3 rounded-node px-3 py-3 text-ink-2">
        <FolderX aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-3" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="break-words font-medium text-ink">
            {entry.name} <span className="font-normal text-ink-2">(unavailable)</span>
          </p>
          <p className="break-words text-sm text-ink-2">{reasonText(entry.reason)}</p>
          <p className="mono break-all text-sm text-ink-3">{entry.rootPath}</p>
        </div>
      </li>
    );
  }
  return (
    <li>
      <Link
        to="/projects/$projectId"
        params={{ projectId: entry.id }}
        className="press focus-ring flex items-start gap-3 rounded-node px-3 py-3 hover:bg-surface-2"
      >
        <FolderOpen aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-3" />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="break-words font-medium text-ink">{entry.name}</span>
          <span className="break-words text-sm text-ink-2">
            Stage: {STAGE_LABELS[entry.stage]}. Updated {updatedAgo(entry.updatedAt, now)}.
          </span>
        </span>
      </Link>
    </li>
  );
}

/** Recent projects, or the one empty line with the sample project. */
export function RecentProjects({
  recent,
  busy,
  onReload,
  onOpenSample,
  sampleError,
  now,
}: RecentProjectsProps) {
  const rows =
    recent.status === 'ready'
      ? recent.projects.map((entry) => <ProjectRow key={entry.id} entry={entry} now={now} />)
      : [];
  const headingId = useId();
  let body;
  if (recent.status === 'loading') {
    body = <p className="text-sm text-ink-3">Loading your projects.</p>;
  } else if (recent.status === 'failed') {
    body = (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-fail">
          The recent projects could not be loaded: {recent.message}
        </p>
        <Button size="sm" icon={<RotateCw />} onClick={onReload}>
          Try again
        </Button>
      </div>
    );
  } else if (recent.projects.length === 0) {
    body = (
      <div className="flex flex-col items-start gap-3">
        <p className="max-w-prose text-sm text-ink-2">{EMPTY_LINE}</p>
        <Button icon={<FolderOpen />} busy={busy} onClick={onOpenSample}>
          Open the sample project
        </Button>
        {sampleError === null ? null : (
          <p role="alert" className="text-sm text-fail">
            The sample project could not be opened: {sampleError}
          </p>
        )}
      </div>
    );
  } else {
    body = <ul className="-mx-3 flex flex-col">{rows}</ul>;
  }
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-md font-semibold text-ink">
        Recent projects
      </h2>
      {body}
    </section>
  );
}
