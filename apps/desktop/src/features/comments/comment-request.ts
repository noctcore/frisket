import type { ElementComment } from '@frisket/contracts';

import type { CommentsRequest } from '../../lib/session-state.ts';
import { commandRequest } from '../inspector/command-request.ts';
import type { CaptureOutcome } from '../selection/selection.hooks.ts';
import { type Selection, stampTarget } from '../selection/selection-store.ts';
import { elementKind } from '../selection/selection-text.ts';

/** Said in the prompt and the chip for a comment whose element was captured: comments go without crops. */
export const COMMENT_NO_CROP = 'Sent from a comment, so no crop was taken.';

/**
 * The comment's element as a selection, so a capture and the request are built the same way as
 * for a click; null for a stamp that does not read as a safe project path (the sidecar checks the
 * file on every read, so this is a second look).
 */
export function commentSelection(comment: ElementComment): Selection | null {
  const { element } = comment;
  const target = stampTarget(element.stamp);
  if (target === null) return null;
  return {
    stamp: element.stamp,
    index: element.index,
    source: target.source,
    path: target.path,
    tag: element.tag,
    component: element.component,
    text: element.text,
    styles: [],
    device: element.device,
  };
}

/** What the inspector and the cards call a comment's element. */
export function commentName(comment: ElementComment): string {
  return comment.element.component ?? elementKind(comment.element.tag);
}

/** The element's last known source place, `app/src/...:18`, or the raw stamp when it is unusable. */
export function commentWhere(comment: ElementComment): string {
  const target = stampTarget(comment.element.stamp);
  return target === null ? comment.element.stamp : `${target.path}:${String(target.source.line)}`;
}

/** The element's file name and line, `Hero.tsx:18`, short enough for a card or a list row. */
export function commentFileLine(comment: ElementComment): string {
  return shortFileLine(comment.element.stamp);
}

/** A stamp's file name and line, `Hero.tsx:18`, or the raw stamp when it is unusable. */
export function shortFileLine(stamp: string): string {
  const target = stampTarget(stamp);
  if (target === null) return stamp;
  return `${target.path.split('/').at(-1) ?? target.path}:${String(target.source.line)}`;
}

/** The text a Send to agent goes with; each comment is the request for its element. */
export function commentsCommand(count: number): string {
  return count === 1
    ? 'Make the change this comment asks for.'
    : `Make the changes these ${String(count)} comments ask for.`;
}

/**
 * The request for comments sent together: each comment, the person's words, with its element's
 * context built by the same code as a command from the inspector (what the proof answered now, or
 * what the click reported and why there is no more). Comments go without crops.
 */
export function commentsRequest(
  items: readonly {
    readonly comment: ElementComment;
    readonly selection: Selection;
    readonly outcome: CaptureOutcome;
  }[],
): CommentsRequest {
  return {
    comments: items.map(({ comment, selection, outcome }) => {
      const { selection: context } = commandRequest(selection, outcome);
      return {
        comment: comment.text,
        selection: {
          ...context,
          crop: null,
          cropNote: context.crop === null ? context.cropNote : COMMENT_NO_CROP,
        },
      };
    }),
    images: [],
  };
}
