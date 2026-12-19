import type { ProposalNote } from './proposal-store.ts';

/** A turn as the chat keys it: `<segment index>:<turn id>`, with the prompt it was sent with. */
export interface ChatTurnRef {
  readonly key: string;
  readonly prompt: string | null;
}

export interface PlacedNotes {
  /** Notes to show after the turn with this key. */
  readonly byTurn: ReadonlyMap<string, readonly ProposalNote[]>;
  /** Notes whose turn is not in the chat (a new chat, an older session): shown at the end. */
  readonly trailing: readonly ProposalNote[];
}

/**
 * Where each proposal note goes in the chat: after the latest turn sent with the proposal's
 * prompt, since that turn made the change. Turns come oldest first.
 */
export function placeNotes(
  turns: readonly ChatTurnRef[],
  notes: readonly ProposalNote[],
): PlacedNotes {
  const byTurn = new Map<string, ProposalNote[]>();
  const trailing: ProposalNote[] = [];
  const lastByPrompt = new Map<string, string>();
  for (const turn of turns) if (turn.prompt !== null) lastByPrompt.set(turn.prompt, turn.key);
  for (const note of notes) {
    const key = note.prompt === null ? undefined : lastByPrompt.get(note.prompt);
    if (key === undefined) trailing.push(note);
    else byTurn.set(key, [...(byTurn.get(key) ?? []), note]);
  }
  return { byTurn, trailing };
}
