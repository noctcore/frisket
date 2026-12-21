import type { Proposal } from '@frisket/contracts';
import { Check, CircleAlert, GitCompareArrows } from 'lucide-react';

import { Button } from '../../components/index.ts';
import type { ProposalNote } from './proposal-store.ts';

/** One proposal note in the chat: what Apply, Compare or Discard did, with an icon and words. */
export function ProposalNoteLine({ note }: { readonly note: ProposalNote }) {
  const Icon = note.tone === 'failed' ? CircleAlert : Check;
  return (
    <p
      className={
        note.tone === 'failed'
          ? 'flex items-start gap-2 text-sm text-fail'
          : 'flex items-start gap-2 text-sm text-ink-2'
      }
    >
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span className="wrap-anywhere min-w-0">{note.text}</span>
    </p>
  );
}

/** The notes that follow one turn, or end the chat. */
export function ProposalNotes({ notes }: { readonly notes: readonly ProposalNote[] }) {
  if (notes.length === 0) return null;
  const lines = notes.map((note) => <ProposalNoteLine key={note.id} note={note} />);
  return <div className="flex flex-col gap-3">{lines}</div>;
}

export interface PendingProposalProps {
  readonly proposal: Proposal;
  /** Opens the proposal panel and moves focus to it. */
  readonly onReview: () => void;
  /** The composer points here to say why it cannot send. */
  readonly id?: string;
}

/**
 * Says in the chat that a proposal waits, since the next request is refused until it is applied
 * or discarded. Dashed, as every proposal is. Static text: the proposal panel announces changes.
 */
export function PendingProposal({ proposal, onReview, id }: PendingProposalProps) {
  const count = proposal.files.length;
  const what =
    proposal.status === 'failed'
      ? 'A change could not be captured. Discard it to send your next request.'
      : `${count === 1 ? '1 file waits' : `${String(count)} files wait`} for review. Apply or discard to send your next request.`;
  return (
    <div className="flex items-center gap-3 rounded-node border border-dashed border-ink-3 px-3 py-2">
      <GitCompareArrows aria-hidden="true" className="size-4 shrink-0 text-ink-2" />
      <p id={id} className="min-w-0 flex-1 text-sm text-ink-2">
        {what}
      </p>
      <Button size="sm" onClick={onReview}>
        Review
      </Button>
    </div>
  );
}
