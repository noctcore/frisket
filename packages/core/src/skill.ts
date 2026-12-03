/**
 * A skill either shapes what the agent makes (`craft`) or is a check the export gate runs
 * (`gate-check`). The split drives where the skill shows up and whether it can block an export.
 */
export type SkillKind = 'craft' | 'gate-check';

export interface Skill {
  readonly id: string;
  readonly name: string;
  readonly kind: SkillKind;
  readonly description: string;
  readonly enabled: boolean;
}

export function gateChecks(skills: readonly Skill[]): Skill[] {
  return skills.filter((skill) => skill.enabled && skill.kind === 'gate-check');
}
