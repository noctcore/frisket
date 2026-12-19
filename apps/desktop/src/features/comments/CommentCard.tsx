import { COMMENT_TEXT_MAX } from '@frisket/contracts';
import { ArrowUp, Check, X } from 'lucide-react';
import { type KeyboardEvent, useId } from 'react';

import { Button, IconButton } from '../../components/index.ts';
import { elementKind } from '../selection/selection-text.ts';
import { commentFileLine, commentName, commentWhere, shortFileLine } from './comment-request.ts';
import { useFocusOnOpen } from './CommentCard.hooks.ts';
import type { CommentDraft, ShownComment } from './Comments.hooks.ts';

/** The card's shell: a small island under the proof, in the frame's own column. */
const CARD =
  'mt-2 flex min-w-0 flex-col gap-2.5 rounded-node border border-line bg-surface p-3 text-sm shadow-panel';

/** The comment's number as its pin shows it. */
export function CommentNumber({ number }: { readonly number: number | null }) {
  if (number === null) return null;
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold tabular-nums text-surface forced-color-adjust-none forced-colors:border forced-colors:border-[ButtonText] forced-colors:bg-[ButtonFace] forced-colors:text-[ButtonText]"
    >
      {number}
    </span>
  );
}

export interface CommentComposerProps {
  readonly draft: CommentDraft;
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly saving: boolean;
  /** Why the last comment was refused, until the next try. */
  readonly error: string | null;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

/**
 * The composer comment mode opens under the proof the person clicked in, while the selection ring
 * marks the element. It takes focus when it opens; Enter pins the comment, Shift+Enter adds a
 * line and Escape closes it without saving.
 */
export function CommentComposer({
  draft,
  text,
  onText,
  saving,
  error,
  onSave,
  onCancel,
}: CommentComposerProps) {
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const { selection } = draft;
  const field = useFocusOnOpen(`${selection.device}:${String(selection.index)}:${selection.stamp}`);
  const canSave = !saving && text.trim().length > 0;
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSave) onSave();
  };
  const name = selection.component ?? elementKind(selection.tag);
  return (
    <div role="group" aria-label={`New comment on ${name}`} className={CARD}>
      <div className="flex min-w-0 items-baseline gap-2">
        <label htmlFor={fieldId} className="truncate font-medium text-ink">
          Comment on {name}
        </label>
        <span className="mono ml-auto shrink-0 text-ink-2" title={selection.stamp}>
          {shortFileLine(selection.stamp)}
        </span>
      </div>
      <span id={hintId} className="sr-only">
        Enter pins the comment, Shift+Enter adds a line, Escape closes without saving.
      </span>
      <textarea
        ref={field}
        id={fieldId}
        rows={2}
        value={text}
        maxLength={COMMENT_TEXT_MAX}
        placeholder="What should change here?"
        aria-describedby={error === null ? hintId : `${hintId} ${errorId}`}
        onChange={(event) => {
          onText(event.target.value);
        }}
        onKeyDown={onKeyDown}
        className="focus-ring block max-h-40 min-h-16 w-full resize-none rounded-ctl border border-ctl bg-surface px-2.5 py-2 text-md text-ink placeholder:text-ink-3 hover:border-ink-3"
      />
      {error === null ? null : (
        <p id={errorId} className="text-sm text-fail">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" icon={<Check />} busy={saving} disabled={!canSave} onClick={onSave}>
          Pin comment
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export interface CommentCardProps {
  readonly shown: ShownComment;
  readonly onSend: () => void;
  readonly sendBlocked: string | null;
  readonly sending: boolean;
  readonly onResolve: () => void;
  readonly onClose: () => void;
}

/**
 * An open comment's card under the proof whose pin was pressed: its number, element and source
 * line, the comment, and Send to agent and Resolve. Escape closes it.
 */
export function CommentCard({
  shown,
  onSend,
  sendBlocked,
  sending,
  onResolve,
  onClose,
}: CommentCardProps) {
  const reasonId = useId();
  const { comment, number } = shown;
  const label = `Comment ${String(number ?? '')} on ${commentName(comment)}`;
  return (
    <div
      role="group"
      aria-label={label}
      className={CARD}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <CommentNumber number={number} />
        <span className="truncate font-medium text-ink">{commentName(comment)}</span>
        <span className="mono ml-auto truncate text-ink-2" title={commentWhere(comment)}>
          {commentFileLine(comment)}
        </span>
        <IconButton size="sm" label="Close the comment" icon={<X />} onClick={onClose} />
      </div>
      <p className="whitespace-pre-wrap break-words text-md text-ink">{comment.text}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          icon={<ArrowUp />}
          busy={sending}
          disabled={sendBlocked !== null}
          aria-describedby={sendBlocked === null ? undefined : reasonId}
          onClick={onSend}
        >
          Send to agent
        </Button>
        <Button size="sm" variant="ghost" icon={<Check />} onClick={onResolve}>
          Resolve
        </Button>
      </div>
      {sendBlocked === null ? null : (
        <p id={reasonId} className="text-sm text-ink-2">
          {sendBlocked}
        </p>
      )}
    </div>
  );
}
