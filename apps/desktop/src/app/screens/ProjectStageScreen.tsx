import type { ProjectStage } from '@frisket/core';

import { Panel } from '../../components/index.ts';
import { PANEL_LABELS, type PanelId, STAGE_LABELS } from '../stages.ts';
import { useRememberRoute } from './ProjectStageScreen.hooks.ts';
import { ScreenTitle } from './ScreenTitle.tsx';

export interface ProjectStageScreenProps {
  readonly projectId: string;
  readonly stage: ProjectStage;
  readonly panel: PanelId;
}

const STAGE_SUMMARIES: Record<ProjectStage, string> = {
  references: 'Collect the sites you like. Captures land here as a strip you can annotate.',
  direction: 'Palette, type and skills, checked live against the pinned Home proof.',
  blocks: 'The page flow: pages, the blocks on each and the links between them.',
  design: 'Live proofs at desktop, tablet and mobile, with proposals you apply or discard.',
  export: 'The gate runs every check before the pull request and the handoff unlock.',
};

/** One stage of a project: the open rail panel beside the stage's own surface. Placeholders. */
export function ProjectStageScreen({ projectId, stage, panel }: ProjectStageScreenProps) {
  useRememberRoute(projectId, { stage, panel });
  return (
    // The stage comes first in the document so its h1 precedes the panel's h2; on wide windows
    // the row is reversed to put the panel beside the rail, as in the design.
    <div className="flex flex-col gap-3 lg:flex-row-reverse lg:items-start">
      <Panel className="min-w-0 flex-1">
        <ScreenTitle title={STAGE_LABELS[stage]}>{STAGE_SUMMARIES[stage]}</ScreenTitle>
      </Panel>
      <Panel as="aside" title={PANEL_LABELS[panel]} className="lg:w-72 lg:shrink-0">
        <p className="text-sm text-ink-2">
          {PANEL_LABELS[panel]} is a placeholder until its panel is built.
        </p>
      </Panel>
    </div>
  );
}
