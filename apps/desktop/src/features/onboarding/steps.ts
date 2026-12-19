import { ONBOARDING_STEPS, type OnboardingStep } from '@frisket/contracts';

export interface StepInfo {
  readonly id: OnboardingStep;
  readonly title: string;
  readonly summary: string;
  /** False for steps that arrive with a later version: they show as coming later and can be skipped. */
  readonly built: boolean;
}

/** The five steps in order, as the stepper lists them. */
export const STEPS: readonly StepInfo[] = [
  {
    id: 'check-mac',
    title: 'Check this computer',
    summary: 'Claude CLI, Node, Bun, Git',
    built: true,
  },
  {
    id: 'projects-folder',
    title: 'Projects folder',
    summary: 'Where new projects go',
    built: true,
  },
  { id: 'default-skills', title: 'Default skills', summary: 'What I do by default', built: false },
  {
    id: 'standards-bar',
    title: 'Your standards bar',
    summary: 'How strict I am before export',
    built: false,
  },
  { id: 'figma', title: 'Figma, optional', summary: 'Build Figma files on export', built: false },
];

export const STEP_COUNT = ONBOARDING_STEPS.length;

export function stepIndex(id: OnboardingStep): number {
  return ONBOARDING_STEPS.indexOf(id);
}

export function stepInfo(id: OnboardingStep): StepInfo {
  const info = STEPS.find((step) => step.id === id);
  if (info === undefined) throw new Error(`no onboarding step "${id}"`);
  return info;
}

/** The step before or after `id`, or null at either end. */
export function adjacentStep(id: OnboardingStep, delta: -1 | 1): OnboardingStep | null {
  return ONBOARDING_STEPS[stepIndex(id) + delta] ?? null;
}
