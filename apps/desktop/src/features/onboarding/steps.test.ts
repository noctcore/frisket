import { ONBOARDING_STEPS } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { adjacentStep, STEPS, stepIndex, stepInfo } from './steps.ts';

describe('steps', () => {
  it('lists the five steps in the contract order, the first two built', () => {
    expect(STEPS.map((step) => step.id)).toEqual([...ONBOARDING_STEPS]);
    expect(STEPS.map((step) => step.built)).toEqual([true, true, false, false, false]);
  });

  it('finds a step and its neighbours, null at the ends', () => {
    expect(stepIndex('projects-folder')).toBe(1);
    expect(stepInfo('figma').title).toBe('Figma, optional');
    expect(adjacentStep('check-mac', -1)).toBeNull();
    expect(adjacentStep('check-mac', 1)).toBe('projects-folder');
    expect(adjacentStep('figma', 1)).toBeNull();
    expect(adjacentStep('figma', -1)).toBe('standards-bar');
  });
});
