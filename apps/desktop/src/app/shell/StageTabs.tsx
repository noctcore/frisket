import { PROJECT_STAGES, type ProjectStage } from '@frisket/core';
import { Link } from '@tanstack/react-router';

import { type PanelId, panelOn, STAGE_LABELS } from '../stages.ts';

export interface StageTabsProps {
  readonly projectId: string;
  readonly current: ProjectStage;
  /** The open panel, carried to the next stage when it has it. */
  readonly panel: PanelId;
}

/**
 * The project's stages, in order, as navigation: each is a link and the current one carries
 * aria-current="page". They are links, not ARIA tabs, because each stage is its own screen.
 */
export function StageTabs({ projectId, current, panel }: StageTabsProps) {
  const links = PROJECT_STAGES.map((stage) => {
    const active = stage === current;
    return (
      <li key={stage}>
        <Link
          to="/projects/$projectId/$stage"
          params={{ projectId, stage }}
          search={{ panel: panelOn(stage, panel) }}
          aria-current={active ? 'page' : undefined}
          className={
            active
              ? 'tab press focus-ring flex h-8 items-center rounded-[6px] border border-transparent bg-ink px-4 text-sm font-medium text-surface'
              : 'tab press focus-ring flex h-8 items-center rounded-[6px] border border-transparent px-4 text-sm font-medium text-ink-2 hover:bg-surface-3 hover:text-ink'
          }
        >
          {STAGE_LABELS[stage]}
        </Link>
      </li>
    );
  });
  return (
    <nav aria-label="Stages">
      <ol className="flex items-center gap-1 rounded-node-sm border border-line bg-surface p-1 shadow-panel">
        {links}
      </ol>
    </nav>
  );
}
