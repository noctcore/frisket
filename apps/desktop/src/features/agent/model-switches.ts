import type { ModelDescriptor } from '@frisket/contracts';

import type { Turn } from '../../lib/session-state.ts';

/** The turns of one conversation segment; `modelKnown: false` for turns read from storage. */
interface SegmentTurns {
  readonly turns: readonly Turn[];
  /** False when the turns carry no record of their model (a stored conversation). */
  readonly modelKnown?: boolean;
}

/** The provider's default model, which a turn started without a model ran on. */
export const defaultModelOf = (models: readonly ModelDescriptor[]): string | null =>
  models.find((entry) => entry.isDefault)?.id ?? null;

/** The model a turn ran on: its own, else the provider's default; null when that is not known. */
export function modelOfTurn(turn: Turn, models: readonly ModelDescriptor[]): string | null {
  return turn.model ?? defaultModelOf(models);
}

/**
 * Where the conversation switched models: for each turn that ran on another model than the turn
 * before it (also across a resumed session), the display name of its model, keyed like the
 * panel's turn keys (`segment:turnId`). Turns whose model is unknown never start a switch.
 */
export function switchedModels(
  segments: readonly SegmentTurns[],
  models: readonly ModelDescriptor[],
): ReadonlyMap<string, string> {
  const switched = new Map<string, string>();
  let previous: string | null = null;
  segments.forEach((segment, index) => {
    for (const turn of segment.turns) {
      const used = segment.modelKnown === false ? null : modelOfTurn(turn, models);
      if (previous !== null && used !== null && used !== previous) {
        switched.set(
          `${String(index)}:${String(turn.turnId)}`,
          models.find((entry) => entry.id === used)?.displayName ?? used,
        );
      }
      previous = used;
    }
  });
  return switched;
}
