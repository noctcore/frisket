import type { ProposalShown } from '@frisket/contracts';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { type DiffFile, parsePatch } from './parse-patch.ts';
import type { ProposalNote } from './proposal-store.ts';
import {
  applyShortcutLabel,
  type ProposalsView,
  useApplyShortcut,
  useProposals,
} from './Proposals.hooks.ts';

export interface ProposalPanelState {
  readonly proposals: ProposalsView;
  readonly files: readonly DiffFile[];
  /** Which files the project shows, counting a Compare on its way. */
  readonly view: ProposalShown;
  /** A captured proposal waits: Apply and Compare can work on it. */
  readonly pending: boolean;
  readonly canApply: boolean;
  readonly shortcut: ReturnType<typeof applyShortcutLabel>;
  /** The newest note, for the panel's live region. */
  readonly lastNote: string;
  /** The newest note itself, which the empty panel shows after Apply or Discard. */
  readonly lastNoteItem: ProposalNote | undefined;
  readonly discardRef: RefObject<HTMLButtonElement | null>;
  readonly applyRef: RefObject<HTMLButtonElement | null>;
  readonly compareRef: RefObject<HTMLButtonElement | null>;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly questionRef: RefObject<HTMLDivElement | null>;
  /** Long code lines wrap, or scroll sideways: the person's choice, else wrap when wide. */
  readonly wrap: boolean;
  readonly panelRef: RefObject<HTMLElement | null>;
  readonly toggleWrap: () => void;
  /** The whole request shows, not its first lines. */
  readonly promptOpen: boolean;
  readonly togglePrompt: () => void;
  readonly promptRef: RefObject<HTMLParagraphElement | null>;
  /** The request does not fit its two lines, so it offers to show the rest. */
  readonly promptCut: boolean;
}

/** Narrower than this (in px), wrapped code breaks every few words, so lines scroll instead. */
const WRAP_WIDTH = 560;

/** A boolean with a stable toggle. */
function useToggle(initial: boolean): [boolean, () => void] {
  const [value, setValue] = useState(initial);
  const toggle = useCallback(() => {
    setValue((current) => !current);
  }, []);
  return [value, toggle];
}

/**
 * The proposal panel's state: the parsed diff, the Apply shortcut, and focus: the panel's
 * heading when the rail or the chat asks for it, the overwrite question when it appears.
 */
export function useProposalPanel(client: SidecarClient, projectId: string): ProposalPanelState {
  const proposals = useProposals(client, projectId);
  const { proposal, action, showing, overwrite, notes, wantsFocus, focusTaken } = proposals;
  const panelRef = useRef<HTMLElement | null>(null);
  const [wide, setWide] = useState(true);
  const [wrapChoice, setWrapChoice] = useState<boolean | null>(null);
  const wrap = wrapChoice ?? wide;
  const toggleWrap = useCallback(() => {
    setWrapChoice(!wrap);
  }, [wrap]);
  const [promptOpen, togglePrompt] = useToggle(false);
  const promptRef = useRef<HTMLParagraphElement | null>(null);
  const [promptCut, setPromptCut] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const discardRef = useRef<HTMLButtonElement | null>(null);
  const applyRef = useRef<HTMLButtonElement | null>(null);
  const compareRef = useRef<HTMLButtonElement | null>(null);
  const questionRef = useRef<HTMLDivElement | null>(null);
  const files = useMemo(
    () => (proposal === null ? [] : parsePatch(proposal.patch, proposal.files)),
    [proposal],
  );
  const pending = proposal?.status === 'pending';
  const canApply = pending && action === null && overwrite === null;
  useApplyShortcut(canApply, proposals.apply, panelRef, applyRef);

  // Until the person chooses, lines wrap only where the panel is wide enough for wrapped code to
  // read well; a narrow panel scrolls long lines sideways instead.
  useEffect(() => {
    const element = panelRef.current;
    if (element === null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      setWide(element.clientWidth >= WRAP_WIDTH);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  // Focus waits a tick, so a stage change that brought the panel here moves focus to the screen
  // first and this one wins.
  useEffect(() => {
    if (!wantsFocus) return undefined;
    const timer = setTimeout(() => {
      headingRef.current?.focus();
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      headingRef.current?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
      focusTaken();
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [wantsFocus, focusTaken]);
  // Apply or Discard removes the buttons that had focus; the heading takes it, so a keyboard user
  // stays in the panel and hears its new state.
  const hadProposal = useRef(false);
  useEffect(() => {
    const had = hadProposal.current;
    hadProposal.current = proposal !== null;
    if (!had || proposal !== null) return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost) headingRef.current?.focus();
  }, [proposal]);
  // A busy button is disabled, which drops its focus; when the action ends with the proposal
  // still waiting, focus goes back to the button that started it.
  const running = useRef(action);
  useEffect(() => {
    const ended = running.current;
    running.current = action;
    if (ended === null || action !== null || proposal === null) return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (!lost) return;
    const button = { apply: applyRef, compare: compareRef, discard: discardRef }[ended];
    button.current?.focus();
  }, [action, proposal]);
  // Whether the clamped request hides anything, measured again whenever the panel resizes.
  const prompt = proposal?.prompt;
  useEffect(() => {
    const element = promptRef.current;
    if (element === null || promptOpen) return undefined;
    const measure = () => {
      setPromptCut(element.scrollHeight > element.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [prompt, promptOpen]);
  // The overwrite question takes focus, so the next key press answers it; once answered with
  // Keep the edits, focus goes back to Discard, where the question came from.
  const asked = useRef(false);
  useEffect(() => {
    if (overwrite !== null) {
      asked.current = true;
      questionRef.current?.focus();
      return;
    }
    if (!asked.current) return;
    asked.current = false;
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (lost) discardRef.current?.focus();
  }, [overwrite]);

  return {
    proposals,
    files,
    view: showing ?? proposal?.view ?? 'proposed',
    pending,
    canApply,
    shortcut: applyShortcutLabel(),
    lastNote: notes.at(-1)?.text ?? '',
    lastNoteItem: proposal === null ? notes.at(-1) : undefined,
    discardRef,
    applyRef,
    compareRef,
    headingRef,
    questionRef,
    wrap,
    toggleWrap,
    panelRef,
    promptOpen,
    togglePrompt,
    promptRef,
    promptCut: promptCut || promptOpen,
  };
}
