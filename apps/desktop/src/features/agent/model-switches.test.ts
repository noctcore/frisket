import { describe, expect, it } from 'vitest';

import type { Turn } from '../../lib/session-state.ts';
import { modelOfTurn, switchedModels } from './model-switches.ts';

const MODELS = [
  { id: 'sonnet', displayName: 'Sonnet', isDefault: true },
  { id: 'opus', displayName: 'Opus', isDefault: false },
];

const turn = (turnId: number, model: string | null) => ({ turnId, model }) as Turn;

describe('switchedModels', () => {
  it('marks a turn that ran on another model than the one before, across segments', () => {
    const segments = [
      { turns: [turn(1, 'sonnet'), turn(2, 'sonnet')] },
      { turns: [turn(1, 'opus'), turn(2, 'opus')] },
    ];
    expect([...switchedModels(segments, MODELS)]).toEqual([['1:1', 'Opus']]);
  });

  it('treats a turn without a model as the provider default', () => {
    const segments = [{ turns: [turn(1, null), turn(2, 'opus'), turn(3, null)] }];
    expect([...switchedModels(segments, MODELS)]).toEqual([
      ['0:2', 'Opus'],
      ['0:3', 'Sonnet'],
    ]);
    expect([...switchedModels([{ turns: [turn(1, null), turn(2, 'sonnet')] }], MODELS)]).toEqual(
      [],
    );
  });

  it('starts no switch from a stored turn or when the default is not known', () => {
    const stored = [{ turns: [turn(1, null)], modelKnown: false }, { turns: [turn(1, 'opus')] }];
    expect([...switchedModels(stored, MODELS)]).toEqual([]);
    expect([...switchedModels([{ turns: [turn(1, null), turn(2, 'opus')] }], [])]).toEqual([]);
    expect(modelOfTurn(turn(1, null), [])).toBeNull();
  });
});
