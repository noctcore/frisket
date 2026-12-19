import { describe, expect, it } from 'vitest';

import { placeNotes } from './notes.ts';
import type { ProposalNote } from './proposal-store.ts';

const note = (id: number, prompt: string | null): ProposalNote => ({
  id,
  prompt,
  text: `note ${String(id)}`,
  tone: 'done',
});

describe('placeNotes', () => {
  it('puts each note after the latest turn with its prompt, and the rest at the end', () => {
    const placed = placeNotes(
      [
        { key: '0:1', prompt: 'Make it bolder' },
        { key: '0:2', prompt: 'Fix the footer' },
        { key: '1:1', prompt: 'Make it bolder' },
        { key: '1:2', prompt: null },
      ],
      [note(1, 'Fix the footer'), note(2, 'Make it bolder'), note(3, 'Gone'), note(4, null)],
    );
    expect(
      Object.fromEntries([...placed.byTurn].map(([key, list]) => [key, list.map((n) => n.id)])),
    ).toEqual({ '0:2': [1], '1:1': [2] });
    expect(placed.trailing.map((n) => n.id)).toEqual([3, 4]);
  });
});
