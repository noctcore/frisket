import { PROJECT_STAGES, type ProjectStage } from '@frisket/core';

/** The visible name of each stage, in the order of PROJECT_STAGES. */
export const STAGE_LABELS: Record<ProjectStage, string> = {
  references: 'References',
  direction: 'Direction',
  blocks: 'Blocks',
  design: 'Design',
  export: 'Export',
};

/** The rail's fixed core: the same on every stage. */
export const CORE_PANELS = ['pages', 'layers', 'tokens'] as const;

/**
 * Each stage's own panels, shown in the rail after the divider. Placeholders until the stage
 * screens land; the ids are what the `panel` search parameter carries.
 */
export const STAGE_PANELS = {
  references: ['captures'],
  direction: ['palette', 'type', 'skills'],
  blocks: ['library'],
  design: ['blocks', 'checks'],
  export: ['gate', 'handoff'],
} as const satisfies Record<ProjectStage, readonly string[]>;

export type CorePanel = (typeof CORE_PANELS)[number];
export type StagePanel = (typeof STAGE_PANELS)[ProjectStage][number];
export type PanelId = CorePanel | StagePanel;

export const PANEL_LABELS: Record<PanelId, string> = {
  pages: 'Pages',
  layers: 'Layers',
  tokens: 'Tokens',
  captures: 'Captures',
  palette: 'Palette',
  type: 'Type',
  skills: 'Skills',
  library: 'Library',
  blocks: 'Blocks',
  checks: 'Checks',
  gate: 'Gate',
  handoff: 'Handoff',
};

export const FIRST_STAGE: ProjectStage = PROJECT_STAGES[0];
export const DEFAULT_PANEL: PanelId = 'pages';

export function isStage(value: unknown): value is ProjectStage {
  return typeof value === 'string' && (PROJECT_STAGES as readonly string[]).includes(value);
}

/** The panels the rail shows on `stage`: the core first, then the stage's own. */
export function panelsFor(stage: ProjectStage): readonly PanelId[] {
  return [...CORE_PANELS, ...STAGE_PANELS[stage]];
}

/** `panel` when the stage has it, else the default, so a stale link never shows an empty rail. */
export function panelOn(stage: ProjectStage, panel: unknown): PanelId {
  return panelsFor(stage).find((id) => id === panel) ?? DEFAULT_PANEL;
}
