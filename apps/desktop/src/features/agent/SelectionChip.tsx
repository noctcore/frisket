import { type CommentRequest, type SelectionContext, trimmedPartsText } from '@frisket/core';
import { MousePointerClick } from 'lucide-react';
import type { ReactNode } from 'react';

import { elementKind } from '../selection/selection-text.ts';

/** What the chip calls the element: its component, or a plain word for its tag. */
export function contextName(context: Pick<SelectionContext, 'component' | 'tag'>): string {
  return context.component ?? elementKind(context.tag);
}

/** The element's file and line as the inspector shows them: the stamp without its column. */
function stampWhere(stamp: string): string {
  return stamp.replace(/:\d+$/, '');
}

/** The path with a break opportunity after each folder, so a narrow chat wraps it between names. */
function breakable(path: string): ReactNode[] {
  return path
    .split('/')
    .flatMap((part, index, parts) =>
      index === parts.length - 1 ? [part] : [`${part}/`, <wbr key={index} />],
    );
}

/** The small print under the chip's name: what went without the crop, and what was trimmed. */
function notes(context: SelectionContext): string[] {
  const trimmed = trimmedPartsText(context);
  return [
    ...(context.crop === null ? ['No crop'] : []),
    ...(trimmed === null
      ? []
      : [`${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)} shortened`]),
  ];
}

/**
 * The selected element a command was about, at the top of the request in the chat: the crop's
 * thumbnail, the element's name and its source file and line, so a past request stays
 * understandable after the selection is gone and after a reload from the transcript. Static: it
 * carries no live role.
 */
export function SelectionChip({
  context,
  comment = null,
}: {
  readonly context: SelectionContext;
  /** The person's comment on the element, when the request came from comments. */
  readonly comment?: string | null;
}) {
  const thumbnail = context.crop?.thumbnail ?? null;
  const extra = notes(context);
  const where = stampWhere(context.stamp);
  return (
    <div className="mb-2.5 flex min-w-0 items-center gap-3 border-b border-line-2 pb-2.5">
      {thumbnail === null ? (
        <span
          aria-hidden="true"
          className="grid h-10 w-16 shrink-0 place-items-center rounded-ctl bg-surface-2 text-ink-3"
        >
          <MousePointerClick className="size-4" />
        </span>
      ) : (
        <img
          src={thumbnail}
          alt=""
          className="h-10 w-16 shrink-0 rounded-ctl bg-surface-2 object-contain"
        />
      )}
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate text-sm text-ink" title={`${contextName(context)} <${context.tag}>`}>
          <span className="sr-only">About </span>
          <span className="font-medium">{contextName(context)}</span>
          <span className="mono ml-1.5 text-ink-3">{`<${context.tag}>`}</span>
        </p>
        <p className="mono text-ink-2">{breakable(where)}</p>
        {comment === null && extra.length > 0 ? (
          <p className="text-sm text-ink-3">{extra.join(', ')}</p>
        ) : null}
        {comment === null ? null : (
          <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-ink">
            <span className="sr-only">Comment: </span>
            {comment}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * The comments a Send to agent carried, at the top of the request in the chat: each element as a
 * chip with the comment under its name, in the order the prompt numbers them.
 */
export function CommentChips({ comments }: { readonly comments: readonly CommentRequest[] }) {
  const items = comments.map(({ comment, selection }, index) => (
    <li key={`${selection.stamp}:${String(index)}`}>
      <SelectionChip context={selection} comment={comment} />
    </li>
  ));
  return (
    <ol aria-label="Comments sent" className="flex flex-col">
      {items}
    </ol>
  );
}
