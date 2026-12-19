import { type SelectionContext, selectionWhere, trimmedPartsText } from '@frisket/core';
import { MousePointerClick } from 'lucide-react';

import { elementKind } from '../selection/selection-text.ts';

/** What the chip calls the element: its component, or a plain word for its tag. */
export function contextName(context: Pick<SelectionContext, 'component' | 'tag'>): string {
  return context.component ?? elementKind(context.tag);
}

/** The small print under the chip's name: what went without the crop, and what was trimmed. */
function notes(context: SelectionContext): string[] {
  const trimmed = trimmedPartsText(context);
  return [
    ...(context.crop === null ? ['No crop'] : []),
    ...(trimmed === null ? [] : [`Trimmed: ${trimmed}`]),
  ];
}

/**
 * The selected element a command was about, at the top of the request in the chat: the crop's
 * thumbnail, the element's name and its source file and line, so a past request stays
 * understandable after the selection is gone and after a reload from the transcript. Static: it
 * carries no live role.
 */
export function SelectionChip({ context }: { readonly context: SelectionContext }) {
  const thumbnail = context.crop?.thumbnail ?? null;
  const extra = notes(context);
  return (
    <div className="mb-2 flex min-w-0 items-center gap-2.5 rounded-node border border-line bg-surface px-2 py-1.5">
      {thumbnail === null ? (
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-ctl bg-surface-2 text-ink-3"
        >
          <MousePointerClick className="size-4" />
        </span>
      ) : (
        <img
          src={thumbnail}
          alt=""
          className="size-9 shrink-0 rounded-ctl border border-line bg-surface-2 object-contain"
        />
      )}
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm text-ink">
          <span className="sr-only">About </span>
          <span className="font-medium">{contextName(context)}</span>
          <span className="mono ml-1.5 text-ink-3">{`<${context.tag}>`}</span>
        </p>
        <p className="mono truncate text-ink-2" title={selectionWhere(context)}>
          {selectionWhere(context)}
        </p>
        {extra.length === 0 ? null : <p className="text-sm text-ink-3">{extra.join(' · ')}</p>}
      </div>
    </div>
  );
}
