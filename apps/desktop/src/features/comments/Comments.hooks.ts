import {
  type CommentElement,
  COMMENTS_PER_TURN_MAX,
  type ElementComment,
  type ProofPin,
} from '@frisket/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useAgentChat } from '../agent/AgentPanel.hooks.ts';
import { COMMAND_BLOCKED } from '../inspector/CommandField.hooks.ts';
import { useProposals } from '../proposals/Proposals.hooks.ts';
import { proposalStoreFor } from '../proposals/proposal-store.ts';
import { pinKey, type PinRects, pinPlace } from '../selection/pin-rects.ts';
import {
  type CaptureOutcome,
  type CaptureTarget,
  escapeBelongsElsewhere,
} from '../selection/selection.hooks.ts';
import {
  type Selection,
  type SelectionStore,
  selectionStore,
} from '../selection/selection-store.ts';
import { type FocusPlan, runFocusPlan } from './comment-focus.ts';
import { type CommentStore, commentStoreFor, NO_COMMENTS } from './comment-store.ts';
import { commentSelection, commentsCommand, commentsRequest } from './comment-request.ts';

/** Where a comment's element is: on a shown proof, gone from every proof that answered, or not known yet. */
export type CommentPlace = 'shown' | 'orphaned' | 'unknown';

/** A comment as the proofs and the inspector show it. */
export interface ShownComment {
  readonly comment: ElementComment;
  /** The number its pin and its card show, counting open comments from 1; null once resolved. */
  readonly number: number | null;
  readonly place: CommentPlace;
}

/** A comment being written, pinned to the element the person clicked in comment mode. */
export interface CommentDraft {
  readonly element: CommentElement;
  /** The clicked element as a selection, for its name and source. */
  readonly selection: Selection;
}

/** Why Send to agent cannot go now, besides the reasons the command field shares. */
export const SEND_BLOCKED = {
  none: 'Check the comments to send.',
  tooMany: `Send at most ${String(COMMENTS_PER_TURN_MAX)} comments at once.`,
} as const;

/** Comment mode and its composer. */
export interface CommentComposerView {
  /** Comment mode: a click in a proof opens the composer. */
  readonly mode: boolean;
  setMode: (on: boolean) => void;
  readonly draft: CommentDraft | null;
  readonly text: string;
  setText: (text: string) => void;
  readonly saving: boolean;
  save: () => void;
  cancel: () => void;
}

/** Send to agent: the comments checked in the list, and the send itself. */
export interface CommentSendView {
  readonly checked: ReadonlySet<string>;
  toggle: (commentId: string) => void;
  /** Sends the given comments (or the checked ones) to the agent as one request. */
  send: (commentIds?: readonly string[]) => void;
  readonly sending: boolean;
  /** Why sending the checked comments waits now, or null when they can go. */
  readonly blockedChecked: string | null;
  /** Why any send waits now (a turn, a proposal, the folder opening), or null. */
  readonly blocked: string | null;
  /** Why the last send was refused, until the next one. */
  readonly error: string | null;
}

export interface CommentsView {
  readonly loaded: boolean;
  readonly loadError: string | null;
  /** Why the last change was refused, until the next one. */
  readonly error: string | null;
  readonly open: readonly ShownComment[];
  readonly resolved: readonly ShownComment[];
  readonly composer: CommentComposerView;
  readonly sender: CommentSendView;
  /** The comment whose card is open under its proof, or null. */
  readonly active: string | null;
  setActive: (commentId: string | null) => void;
  /** Resolves or reopens a comment; focus then goes where the plan says. */
  resolve: (commentId: string, resolved: boolean, after?: FocusPlan) => void;
  /** Removes a comment for good; focus then goes where the plan says. */
  remove: (commentId: string, after?: FocusPlan) => void;
}

/** The element of a click in comment mode, from the selection the click made. */
function draftOf(selection: Selection): CommentDraft {
  return {
    selection,
    element: {
      stamp: selection.stamp,
      index: selection.index,
      device: selection.device,
      tag: selection.tag,
      component: selection.component,
      text: selection.text,
    },
  };
}

/** The open and resolved comments, numbered, with where each element is now. */
export function arrangeComments(comments: readonly ElementComment[], rects: PinRects) {
  const open: ShownComment[] = [];
  const resolved: ShownComment[] = [];
  for (const comment of comments) {
    const place = pinPlace(rects, pinKey(comment.element.stamp, comment.element.index));
    if (comment.resolvedAt === null) open.push({ comment, number: open.length + 1, place });
    else resolved.push({ comment, number: null, place });
  }
  return { open, resolved };
}

/** The elements of the open comments, each once, in the order the comments were made. */
export function pinsOf(comments: readonly ElementComment[]): ProofPin[] {
  const seen = new Set<string>();
  const list: ProofPin[] = [];
  for (const comment of comments) {
    const key = pinKey(comment.element.stamp, comment.element.index);
    if (comment.resolvedAt !== null || seen.has(key)) continue;
    seen.add(key);
    list.push({ stamp: comment.element.stamp, index: comment.element.index });
  }
  return list;
}

/** The project's comments from the shared store, listed once per project. */
function useProjectComments(client: SidecarClient, projectId: string) {
  const store = commentStoreFor(client);
  const all = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    void store.load(projectId);
  }, [store, projectId]);
  return { store, state: all[projectId] ?? NO_COMMENTS };
}

/**
 * The elements of the project's open comments, for the proofs to keep track of. Read from the
 * same store as {@link useComments}, so the proofs can be told before the comments hook runs.
 */
export function useCommentPins(client: SidecarClient, projectId: string): readonly ProofPin[] {
  const { state } = useProjectComments(client, projectId);
  return useMemo(() => pinsOf(state.comments), [state.comments]);
}

const noMode = (): void => undefined;

/**
 * Comment mode and its composer. In comment mode a click in a proof (a new selection) opens the
 * composer on that element; a saved comment clears the selection, so its pin shows instead.
 */
function useCommentComposer(
  store: CommentStore,
  projectId: string,
  selections: SelectionStore,
  onOpened: () => void,
  onSaved: (comment: ElementComment) => void,
  onMode: (on: boolean) => void,
): CommentComposerView {
  const [mode, setModeValue] = useState(false);
  const setModeState = useCallback(
    (on: boolean) => {
      setModeValue(on);
      onMode(on);
    },
    [onMode],
  );
  const [draft, setDraft] = useState<CommentDraft | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!mode) return undefined;
    let last = selections.getSnapshot().selection;
    return selections.subscribe(() => {
      const next = selections.getSnapshot().selection;
      const moved =
        next !== null &&
        (next.stamp !== last?.stamp || next.index !== last.index || next.device !== last.device);
      last = next;
      if (!moved) return;
      setDraft(draftOf(next));
      onOpened();
    });
  }, [mode, selections, onOpened]);

  // Escape with no composer open and nothing selected leaves comment mode, like the toggle.
  useEffect(() => {
    if (!mode || draft !== null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || escapeBelongsElsewhere(event)) return;
      if (selections.getSnapshot().selection !== null) return;
      setModeState(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mode, draft, selections, setModeState]);

  const cancel = useCallback(() => {
    setDraft(null);
    setText('');
    selections.clear();
  }, [selections]);

  const setMode = useCallback(
    (on: boolean) => {
      setModeState(on);
      if (on) return;
      setDraft(null);
      setText('');
    },
    [setModeState],
  );

  const save = useCallback(() => {
    const words = text.trim();
    if (draft === null || words.length === 0 || saving) return;
    setSaving(true);
    void store
      .add(projectId, draft.element, words)
      .then((comment) => {
        if (comment === null) return;
        setDraft(null);
        setText('');
        selections.clear();
        onSaved(comment);
      })
      .finally(() => {
        setSaving(false);
      });
  }, [draft, text, projectId, saving, selections, store, onSaved]);

  return { mode, setMode, draft, text, setText, saving, save, cancel };
}

/**
 * Send to agent. A send goes to the project's agent conversation like a command from the
 * inspector, with each element's context captured from a proof that shows it, waits for a
 * running turn or a waiting proposal the same way, and marks the comments sent (they stay open).
 */
function useCommentSend(
  client: SidecarClient,
  store: CommentStore,
  projectId: string,
  cwd: string | null,
  open: readonly ShownComment[],
  capture: (target: CaptureTarget) => Promise<CaptureOutcome>,
): CommentSendView {
  const chat = useAgentChat(client, cwd, projectId, false);
  const waiting = useProposals(client, projectId).proposal !== null;
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  const openIds = useMemo(() => new Set(open.map(({ comment }) => comment.id)), [open]);
  const checkedOpen = useMemo(
    () => new Set([...checked].filter((id) => openIds.has(id))),
    [checked, openIds],
  );
  const blocked =
    cwd === null
      ? COMMAND_BLOCKED.opening
      : waiting
        ? COMMAND_BLOCKED.proposal
        : chat.running
          ? COMMAND_BLOCKED.running
          : null;
  const blockedChecked =
    blocked ??
    (checkedOpen.size === 0
      ? SEND_BLOCKED.none
      : checkedOpen.size > COMMENTS_PER_TURN_MAX
        ? SEND_BLOCKED.tooMany
        : null);

  const toggle = useCallback((commentId: string) => {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(commentId)) next.delete(commentId);
      else next.add(commentId);
      return next;
    });
  }, []);

  const { send: sendTurn } = chat;
  const send = useCallback(
    (commentIds?: readonly string[]) => {
      const ids = commentIds ?? [...checkedOpen];
      const items = open.flatMap(({ comment }) => {
        const selection = ids.includes(comment.id) ? commentSelection(comment) : null;
        return selection === null ? [] : [{ comment, selection }];
      });
      if (sending || blocked !== null || items.length === 0) return;
      if (items.length > COMMENTS_PER_TURN_MAX) return;
      setSending(true);
      setFailed(false);
      void Promise.all(items.map(({ selection }) => capture(selection)))
        .then((outcomes) =>
          sendTurn(
            commentsCommand(items.length),
            commentsRequest(
              items.map((item, at) => ({
                ...item,
                outcome: outcomes[at] ?? { kind: 'none', note: '' },
              })),
            ),
          ),
        )
        .then(async (accepted) => {
          if (!accepted) {
            setFailed(true);
            // A refusal may be a proposal that appeared since the last look.
            void proposalStoreFor(client).load(projectId);
            return;
          }
          setChecked(new Set());
          await store.markSent(
            projectId,
            items.map(({ comment }) => comment.id),
          );
        })
        .finally(() => {
          setSending(false);
        });
    },
    [blocked, capture, checkedOpen, client, open, projectId, sendTurn, sending, store],
  );

  return {
    checked: checkedOpen,
    toggle,
    send,
    sending,
    blockedChecked,
    blocked,
    error: failed ? (chat.error ?? 'The comments were not sent.') : null,
  };
}

/** Whether the comment a plan waits on is still where it was acted on. */
function stillThere(
  plan: FocusPlan,
  open: readonly ShownComment[],
  resolved: readonly ShownComment[],
): boolean {
  const list = plan.from === 'resolved' ? resolved : open;
  return list.some((shown) => shown.comment.id === plan.id);
}

/**
 * Holds the focus plan of a resolve or remove until its comment leaves the list it was in, then
 * runs it after the lists have drawn. A refused change drops the plan, so focus stays put.
 */
function useFocusAfter(open: readonly ShownComment[], resolved: readonly ShownComment[]) {
  const plan = useRef<FocusPlan | null>(null);
  useEffect(() => {
    const waiting = plan.current;
    if (waiting === null || stillThere(waiting, open, resolved)) return;
    plan.current = null;
    runFocusPlan(waiting);
  }, [open, resolved]);
  return useMemo(
    () => ({
      expect: (next: FocusPlan | undefined) => {
        if (next !== undefined) plan.current = next;
      },
      drop: (failed: FocusPlan | undefined) => {
        if (failed !== undefined && plan.current === failed) plan.current = null;
      },
    }),
    [],
  );
}

/**
 * The project's comments in the workspace: the list from the sidecar, comment mode and its
 * composer, the card open under a proof, and Send to agent.
 */
export function useComments(
  client: SidecarClient,
  projectId: string,
  cwd: string | null,
  rects: PinRects,
  capture: (target: CaptureTarget) => Promise<CaptureOutcome>,
  selections: SelectionStore = selectionStore,
  /** Told whenever comment mode turns on or off. */
  onCommentMode: (on: boolean) => void = noMode,
): CommentsView {
  const { store, state } = useProjectComments(client, projectId);
  const [active, setActive] = useState<string | null>(null);
  const { open, resolved } = useMemo(
    () => arrangeComments(state.comments, rects),
    [state.comments, rects],
  );
  const closeCard = useCallback(() => {
    setActive(null);
  }, []);
  const openCard = useCallback((comment: ElementComment) => {
    setActive(comment.id);
  }, []);
  const composer = useCommentComposer(
    store,
    projectId,
    selections,
    closeCard,
    openCard,
    onCommentMode,
  );
  const sender = useCommentSend(client, store, projectId, cwd, open, capture);

  const after = useFocusAfter(open, resolved);
  const resolve = useCallback(
    (commentId: string, isResolved: boolean, plan?: FocusPlan) => {
      after.expect(plan);
      void store.resolve(projectId, commentId, isResolved).then((done) => {
        if (!done) after.drop(plan);
        if (done && isResolved) setActive((current) => (current === commentId ? null : current));
      });
    },
    [after, projectId, store],
  );
  const remove = useCallback(
    (commentId: string, plan?: FocusPlan) => {
      after.expect(plan);
      void store.remove(projectId, commentId).then((done) => {
        if (!done) after.drop(plan);
        if (done) setActive((current) => (current === commentId ? null : current));
      });
    },
    [after, projectId, store],
  );

  return {
    loaded: state.loaded,
    loadError: state.loadError,
    error: sender.error ?? state.error,
    open,
    resolved,
    composer,
    sender,
    active,
    setActive,
    resolve,
    remove,
  };
}
