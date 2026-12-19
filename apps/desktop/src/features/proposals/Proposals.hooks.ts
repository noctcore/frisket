import type { ProposalView } from '@frisket/contracts';
import { type RefObject, useEffect, useMemo, useSyncExternalStore } from 'react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { detectOs } from '../first-boot/install-commands.ts';
import { platformString } from '../first-boot/FirstBoot.hooks.ts';
import {
  NO_PROPOSALS,
  type ProjectProposals,
  type ProposalStore,
  proposalStoreFor,
} from './proposal-store.ts';

export interface ProposalsView extends ProjectProposals {
  apply: () => void;
  discard: (overwrite?: boolean) => void;
  keepEdits: () => void;
  compare: (show: ProposalView) => void;
  requestFocus: () => void;
  focusTaken: () => void;
}

/**
 * The project's waiting proposal and the actions on it. Every component using it sees the same
 * state: the panel, the chat and the rail. Lists the proposals once per project on mount; the
 * sidecar's `proposals.changed` keeps it current after every turn.
 */
export function useProposals(client: SidecarClient, projectId: string | null): ProposalsView {
  const store: ProposalStore = proposalStoreFor(client);
  const all = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const state = (projectId === null ? undefined : all[projectId]) ?? NO_PROPOSALS;
  useEffect(() => {
    if (projectId !== null) void store.load(projectId);
  }, [store, projectId]);
  return useMemo(() => {
    const on = (run: (id: string) => void) => () => {
      if (projectId !== null) run(projectId);
    };
    return {
      ...state,
      apply: on((id) => void store.apply(id)),
      discard: (overwrite = false) => {
        if (projectId !== null) void store.discard(projectId, overwrite);
      },
      keepEdits: on((id) => {
        store.keepEdits(id);
      }),
      compare: (show) => {
        if (projectId !== null) void store.compare(projectId, show);
      },
      requestFocus: on((id) => {
        store.requestFocus(id);
      }),
      focusTaken: on((id) => {
        store.focusTaken(id);
      }),
    };
  }, [state, store, projectId]);
}

/** True for a key press that lands where the person is typing. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/** The Apply shortcut as the platform writes it. */
export function applyShortcutLabel(): {
  readonly keys: string;
  readonly spoken: string;
  /** The `aria-keyshortcuts` value. */
  readonly aria: string;
} {
  return detectOs(platformString()) === 'macos'
    ? { keys: '⌘↵', spoken: 'Command+Enter', aria: 'Meta+Enter' }
    : { keys: 'Ctrl+Enter', spoken: 'Control+Enter', aria: 'Control+Enter' };
}

/** True when some of the element shows in the window. */
export function isInViewport(element: Element | null): boolean {
  if (element === null) return false;
  const rect = element.getBoundingClientRect();
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth
  );
}

/**
 * Command+Enter (Control+Enter off macOS) applies the proposal when focus is in the panel, or
 * nowhere in particular while the Apply button shows, so a proposal scrolled out of sight is
 * never applied unseen; never while typing in a field or the chat composer, where the keys
 * belong to the text, and never from a control in another part of the screen.
 */
export function useApplyShortcut(
  enabled: boolean,
  onApply: () => void,
  scope: RefObject<HTMLElement | null>,
  button: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
      if (event.shiftKey || event.altKey || event.isComposing || event.defaultPrevented) return;
      if (isTypingTarget(event.target)) return;
      // Only from the panel, or with nothing focused and Apply in sight: never from a control
      // elsewhere.
      const inScope =
        (event.target === document.body && isInViewport(button.current)) ||
        (event.target instanceof Node && scope.current?.contains(event.target) === true);
      if (!inScope) return;
      event.preventDefault();
      onApply();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, onApply, scope, button]);
}
