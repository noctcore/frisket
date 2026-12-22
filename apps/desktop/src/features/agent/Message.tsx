import { cx } from '../../components/cx.ts';
import { isCommentsRequest, type Turn } from '../../lib/session-state.ts';
import { SentImages } from '../attachments/SentImages.tsx';
import { CommentChips, SelectionChip } from './SelectionChip.tsx';

/**
 * What the person sent: a bubble at the end of the column, with the element or comments the
 * request was about above the words. A request about an element takes the full width, so its
 * chip never pushes the bubble out of the panel.
 */
export function UserMessage({ turn }: { readonly turn: Turn }) {
  if (turn.prompt === null) return null;
  const { request } = turn;
  return (
    <div
      className={cx(
        'ml-8 flex min-w-0 flex-col gap-2 rounded-node rounded-br-ctl bg-surface-3 px-3.5 py-2.5',
        request === null ? 'max-w-[72ch] self-end' : 'self-stretch',
      )}
    >
      <h3 className="sr-only">You</h3>
      {request === null ? null : isCommentsRequest(request) ? (
        <CommentChips comments={request.comments} />
      ) : (
        <SelectionChip context={request.selection} />
      )}
      <SentImages attachments={turn.attachments} />
      <p className="max-w-[72ch] wrap-anywhere whitespace-pre-wrap text-md text-ink">
        {turn.prompt}
      </p>
    </div>
  );
}

/**
 * The agent is at work and has nothing new to show yet. The word carries a slow sheen (plain
 * under reduced motion and forced colours); the panel's live region says the agent is working, so this is quiet.
 */
export function WorkingLine({ label = 'Working' }: { readonly label?: string }) {
  return (
    <p className="text-sm">
      <span className="working-sheen">{label}</span>
    </p>
  );
}
