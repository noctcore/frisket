import {
  ArrowUp,
  Check,
  CircleAlert,
  MessageSquarePlus,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { type RefObject, useId } from 'react';

import { Button, IconButton, Panel } from '../../components/index.ts';
import type { CommentList } from './comment-focus.ts';
import { commentFileLine, commentName, commentWhere } from './comment-request.ts';
import { CommentNumber } from './CommentCard.tsx';
import type { CommentsView, ShownComment } from './Comments.hooks.ts';
import { useRemoveConfirm } from './CommentsSection.hooks.ts';

/** The time a comment was sent, as the list shows it: `Sent 10:42`. */
function sentText(at: string): string {
  const time = new Date(at);
  return `Sent ${time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

/** What the list says about where a comment's element is and whether it went to the agent. */
function CommentState({ shown }: { readonly shown: ShownComment }) {
  const { comment, place } = shown;
  const orphaned = place === 'orphaned' && comment.resolvedAt === null;
  const sent = comment.sentAt === null ? null : sentText(comment.sentAt);
  return (
    <>
      {orphaned ? (
        <p className="flex items-start gap-1.5 text-sm text-warn">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          Element not found in any proof.
        </p>
      ) : null}
      {sent === null ? null : <p className="text-sm text-ink-2">{sent}</p>}
    </>
  );
}

/**
 * The question Remove asks in the row before the comment goes for good. Keep takes focus and sits
 * where the Remove button was, so a second click or Enter keeps the comment; Escape keeps it too.
 */
function RemoveQuestion({
  safeRef,
  onKeep,
  spoken,
  onRemove,
}: {
  readonly safeRef: RefObject<HTMLButtonElement | null>;
  readonly onKeep: () => void;
  readonly spoken: string;
  readonly onRemove: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={`Remove ${spoken.toLowerCase()}`}
      className="mt-1 flex flex-wrap items-center justify-end gap-2"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onKeep();
      }}
    >
      <p className="mr-auto text-sm text-ink">Remove this comment for good?</p>
      <Button
        size="sm"
        icon={<Trash2 />}
        onClick={onRemove}
        // The fail ink marks the button that destroys; the label says so without the colour.
        className="text-fail hover:bg-fail-soft hover:text-fail"
      >
        Remove
      </Button>
      <Button ref={safeRef} size="sm" variant="ghost" onClick={onKeep}>
        Keep
      </Button>
    </div>
  );
}

/** The disc a resolved row shows where an open one has its number, so the names line up. */
function ResolvedMark() {
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center rounded-full border border-line-2 text-ink-2 forced-colors:border-[ButtonText]"
    >
      <Check className="size-3" strokeWidth={2.5} />
    </span>
  );
}

/** One comment in the list: its number, element, source line, text and actions. */
function CommentRow({
  shown,
  index,
  view,
}: {
  readonly shown: ShownComment;
  /** Its place in its list, so focus can land on the row that takes its place. */
  readonly index: number;
  readonly view: CommentsView;
}) {
  const { comment, number } = shown;
  const isOpen = comment.resolvedAt === null;
  const list: CommentList = isOpen ? 'open' : 'resolved';
  const after = { id: comment.id, from: list, index };
  const { asking, ask, keep, triggerRef, safeRef } = useRemoveConfirm();
  const name = commentName(comment);
  const where = commentWhere(comment);
  const spoken = isOpen ? `Comment ${String(number)} on ${name}` : `Resolved comment on ${name}`;
  return (
    <li className="flex min-w-0 gap-2.5 py-3">
      {isOpen ? (
        <input
          data-row-focus=""
          type="checkbox"
          aria-label={`Send ${spoken.toLowerCase()}`}
          checked={view.sender.checked.has(comment.id)}
          onChange={() => {
            view.sender.toggle(comment.id);
          }}
          className="focus-ring mt-0.5 size-4 shrink-0 accent-ink"
        />
      ) : (
        // Holds the checkbox column so resolved names line up with open ones.
        <span aria-hidden="true" className="size-4 shrink-0" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {isOpen ? <CommentNumber number={number} /> : <ResolvedMark />}
          {/* Holds room for the name, so the source line and actions wrap before it is cut;
              the button inside stays as wide as the name, and so does its hover. */}
          <div className="flex min-w-32 flex-[1_1_8rem]">
            <button
              type="button"
              disabled={!isOpen || shown.place === 'orphaned'}
              aria-pressed={isOpen ? view.active === comment.id : undefined}
              onClick={() => {
                view.setActive(view.active === comment.id ? null : comment.id);
              }}
              className="focus-ring -mx-1 max-w-full truncate rounded-ctl px-1 text-left font-medium text-ink enabled:hover:bg-surface-2 disabled:cursor-default"
            >
              <span className="sr-only">{isOpen ? 'Show on the proof: ' : ''}</span>
              {name}
            </button>
          </div>
          {/* The source line and the actions wrap as one right-aligned group, inside the row. */}
          <div className="-my-1 -mr-1 ml-auto flex min-w-0 flex-wrap items-center justify-end">
            <span className="mono mr-2 text-ink-2" title={where}>
              {commentFileLine(comment)}
            </span>
            <div className="flex shrink-0 items-center">
              {isOpen ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Check />}
                  aria-label={`Resolve ${spoken.toLowerCase()}`}
                  onClick={() => {
                    view.resolve(comment.id, true, after);
                  }}
                >
                  Resolve
                </Button>
              ) : (
                <Button
                  data-row-focus=""
                  size="sm"
                  variant="ghost"
                  icon={<RotateCcw />}
                  aria-label={`Reopen ${spoken.toLowerCase()}`}
                  onClick={() => {
                    view.resolve(comment.id, false, after);
                  }}
                >
                  Reopen
                </Button>
              )}
              <IconButton
                ref={triggerRef}
                size="sm"
                label={`Remove ${spoken.toLowerCase()}`}
                icon={<Trash2 />}
                aria-expanded={asking}
                onClick={asking ? keep : ask}
              />
            </div>
          </div>
        </div>
        <p
          className={
            isOpen
              ? 'line-clamp-3 whitespace-pre-wrap break-words text-sm text-ink'
              : 'line-clamp-2 whitespace-pre-wrap break-words text-sm text-ink-2'
          }
        >
          <span className="sr-only">{spoken}: </span>
          {comment.text}
        </p>
        <CommentState shown={shown} />
        {asking ? (
          <RemoveQuestion
            safeRef={safeRef}
            onKeep={keep}
            spoken={spoken}
            onRemove={() => {
              view.remove(comment.id, after);
            }}
          />
        ) : null}
      </div>
    </li>
  );
}

/**
 * The inspector's Comments section: every open comment, numbered like its pin, with where its
 * element is and whether it went to the agent; a comment whose element no proof has any more
 * stays here with its text and last known line. Checked comments go to the agent together. The
 * resolved ones stay below, folded, until removed. It is the keyboard path to every comment.
 */
export function CommentsSection({ view }: { readonly view: CommentsView }) {
  const reasonId = useId();
  const { open, resolved } = view;
  const count = view.sender.checked.size;
  const empty = open.length === 0 && resolved.length === 0;
  const openRows = open.map((shown, index) => (
    <CommentRow key={shown.comment.id} shown={shown} index={index} view={view} />
  ));
  const resolvedRows = resolved.map((shown, index) => (
    <CommentRow key={shown.comment.id} shown={shown} index={index} view={view} />
  ));
  return (
    <Panel
      title={
        <>
          Comments
          {open.length > 0 ? (
            <span className="ml-2 font-normal tabular-nums text-ink-2">{open.length}</span>
          ) : null}
        </>
      }
      flush
      bodyClassName="px-4 pb-4"
      // Where focus lands when the last comment of a list is resolved or removed.
      data-comments-section=""
      tabIndex={-1}
      className="focus-ring"
    >
      <p role="status" className="sr-only">
        {view.error ?? ''}
      </p>
      {view.loadError === null ? null : (
        <p className="mt-4 flex items-start gap-1.5 text-sm text-fail">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {view.loadError}
        </p>
      )}
      {empty && view.loadError === null ? (
        <div className="mt-4 flex gap-3 text-sm text-ink-2">
          <MessageSquarePlus aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-ink-3" />
          <p className="max-w-[60ch]">
            {view.loaded
              ? 'Turn on Comment in the toolbar, click an element in a proof and say what should change. Comments stay until you resolve them.'
              : 'Reading the comments…'}
          </p>
        </div>
      ) : null}
      {open.length === 0 ? null : (
        <ol aria-label="Open comments" data-comment-list="open" className="divide-y divide-line">
          {openRows}
        </ol>
      )}
      {view.error === null ? null : (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-fail">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {view.error}
        </p>
      )}
      {open.length === 0 ? null : (
        <div className="mt-1 flex flex-col gap-1.5 border-t border-line pt-3">
          <Button
            size="sm"
            icon={<ArrowUp />}
            busy={view.sender.sending}
            disabled={view.sender.blockedChecked !== null}
            aria-describedby={view.sender.blockedChecked === null ? undefined : reasonId}
            onClick={() => {
              view.sender.send();
            }}
            className="self-start"
          >
            {count > 1 ? `Send ${String(count)} to agent` : 'Send to agent'}
          </Button>
          {view.sender.blockedChecked === null ? null : (
            <p id={reasonId} className="text-sm text-ink-2">
              {view.sender.blockedChecked}
            </p>
          )}
        </div>
      )}
      {resolved.length === 0 ? null : (
        <details className="group mt-3 border-t border-line pt-3">
          <summary className="focus-ring cursor-pointer rounded-ctl text-sm font-medium text-ink-2 hover:text-ink">
            Resolved <span className="tabular-nums">{resolved.length}</span>
          </summary>
          <ol
            aria-label="Resolved comments"
            data-comment-list="resolved"
            className="divide-y divide-line"
          >
            {resolvedRows}
          </ol>
        </details>
      )}
    </Panel>
  );
}
