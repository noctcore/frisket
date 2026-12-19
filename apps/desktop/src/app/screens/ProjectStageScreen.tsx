import { DEFAULT_PROOF_DEVICES, type ProjectStage } from '@frisket/core';
import { useRouteContext } from '@tanstack/react-router';

import { Panel } from '../../components/index.ts';
import { AgentPanel } from '../../features/agent/AgentPanel.tsx';
import { Workspace } from '../../features/proofs/Workspace.tsx';
import { useReviewProposal } from '../../features/proposals/ReviewProposal.hooks.ts';
import { PANEL_LABELS, type PanelId, STAGE_LABELS } from '../stages.ts';
import { useProjectFolder, useRememberRoute } from './ProjectStageScreen.hooks.ts';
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

/**
 * One stage of a project: the open rail panel, the stage's own surface and the agent panel. The
 * Design stage is the workspace: its live proofs take the room the rail panel placeholder would,
 * since the proofs are the screen's subject (the rail panels open there once they are built).
 */
export function ProjectStageScreen({ projectId, stage, panel }: ProjectStageScreenProps) {
  useRememberRoute(projectId, { stage, panel });
  const { client } = useRouteContext({ from: '__root__' });
  const folder = useProjectFolder(client, projectId);
  const reviewProposal = useReviewProposal(client, projectId, panel);
  return (
    // The stage comes first in the document so its h1 precedes the panels' h2s; on wide windows
    // the order puts the rail panel beside the rail and the agent on the right, as in the design.
    <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-start xl:flex-nowrap">
      {stage === 'design' ? (
        <div className="min-w-0 flex-1 lg:order-2">
          <Workspace
            client={client}
            projectId={projectId}
            cwd={folder.status === 'open' ? folder.rootPath : null}
            devices={
              folder.status === 'open'
                ? folder.devices
                : folder.status === 'failed'
                  ? DEFAULT_PROOF_DEVICES
                  : null
            }
          />
        </div>
      ) : (
        <Panel className="min-w-0 flex-1 lg:order-2">
          <ScreenTitle title={STAGE_LABELS[stage]}>{STAGE_SUMMARIES[stage]}</ScreenTitle>
        </Panel>
      )}
      <AgentPanel
        key={projectId}
        client={client}
        projectId={projectId}
        cwd={folder.status === 'open' ? folder.rootPath : null}
        folderProblem={folder.status === 'failed' ? folder.message : null}
        onReviewProposal={reviewProposal}
        className="flex h-[560px] flex-col lg:order-3 lg:basis-full xl:sticky xl:top-3 xl:h-[calc(100dvh-96px)] xl:w-[380px] xl:shrink-0 xl:basis-auto"
      />
      {stage === 'design' ? null : (
        <Panel as="aside" title={PANEL_LABELS[panel]} className="lg:order-1 lg:w-72 lg:shrink-0">
          <p className="text-sm text-ink-2">
            {PANEL_LABELS[panel]} is a placeholder until its panel is built.
          </p>
        </Panel>
      )}
    </div>
  );
}
