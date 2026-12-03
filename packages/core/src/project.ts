/** The stages a design project moves through, in order. */
export const PROJECT_STAGES = ['references', 'direction', 'blocks', 'design', 'export'] as const;

export type ProjectStage = (typeof PROJECT_STAGES)[number];

/** A local design project. Paths are absolute and owned by the desktop shell. */
export interface Project {
  readonly id: string;
  readonly name: string;
  readonly rootPath: string;
  readonly stage: ProjectStage;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** The stage after `stage`, or `null` when the project is at the last stage. */
export function nextStage(stage: ProjectStage): ProjectStage | null {
  const index = PROJECT_STAGES.indexOf(stage);
  return PROJECT_STAGES[index + 1] ?? null;
}
