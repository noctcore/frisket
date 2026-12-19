import {
  PROOF_MESSAGE_MAX_SCALE,
  PROOF_MESSAGE_MIN_SCALE,
  PROOF_MESSAGE_VERSION,
  type ProofShellMessage,
} from '@frisket/contracts';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { acceptProofMessage, HELLO, postToFrame } from './proof-message-gate.ts';
import { type SelectionState, type SelectionStore, selectionStore } from './selection-store.ts';

/** What is selected and where each proof shows it. */
export function useSelection(store: SelectionStore = selectionStore): SelectionState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

type ShowMessage = Extract<ProofShellMessage, { type: 'show' }>;

/** What a frame is told to outline for this selection state. */
function showMessage({ selection }: SelectionState): ShowMessage {
  return {
    frisket: PROOF_MESSAGE_VERSION,
    type: 'show',
    stamp: selection?.stamp ?? null,
    index: selection?.index ?? 0,
  };
}

export interface ProofSelection {
  /** A ref callback for a device's frame, so the gate knows which windows are proofs. */
  readonly frameRef: (device: string) => (frame: HTMLIFrameElement | null) => void;
  /** A frame's page loaded (first load, reload or a full reload of the dev server). */
  readonly frameLoaded: (device: string) => void;
  /** A frame's paint scale changed; its overlay draws the hover outline to match. */
  readonly frameScaled: (device: string, scale: number) => void;
}

/** What the proofs canvas needs from the selection. */
export interface CanvasSelection extends ProofSelection {
  /** Where each proof shows the selected element, by device id. */
  readonly rects: SelectionState['rects'];
}

/** Where Escape means something else: typing, a picker, or an open dialog or menu. */
const OWN_ESCAPE =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog, [role="dialog"], [role="alertdialog"], [role="menu"], [role="menubar"], [role="listbox"], [role="combobox"]';
const OPEN_LAYER = 'dialog[open], [aria-modal="true"], [role="menu"]';

/** True when Escape belongs to the focused control or an open dialog or menu, not the selection. */
function escapeBelongsElsewhere(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(OWN_ESCAPE) != null) return true;
  return document.querySelector(OPEN_LAYER) !== null;
}

const viewMessage = (scale: number): ProofShellMessage => ({
  frisket: PROOF_MESSAGE_VERSION,
  type: 'view',
  scale: Math.min(Math.max(scale, PROOF_MESSAGE_MIN_SCALE), PROOF_MESSAGE_MAX_SCALE),
});

/**
 * Connects the proofs to the selection: the shell's one `message` listener (every message goes
 * through `acceptProofMessage`), the hello and the current selection to each frame that loads,
 * the same element shown in every proof when the selection changes, and Escape to clear. The
 * selection is cleared when the project closes or the hook unmounts.
 */
export function useProofSelection(
  src: string | null,
  projectId: string,
  shown: readonly string[] | null,
  store: SelectionStore = selectionStore,
): ProofSelection {
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const refs = useRef(new Map<string, (frame: HTMLIFrameElement | null) => void>());
  const scales = useRef(new Map<string, number>());

  useEffect(() => {
    if (src === null) return undefined;
    const onMessage = (event: MessageEvent) => {
      const accepted = acceptProofMessage(event, src, frames.current);
      if (accepted === null) return;
      const { device, message } = accepted;
      if (message.type === 'select') store.select(device, message);
      else if (message.type === 'rect') store.reportRect(device, message);
      else store.clear();
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [src, store]);

  // Every proof outlines the selected element, whichever proof it was picked in.
  useEffect(() => {
    if (src === null) return undefined;
    let shown = showMessage(store.getSnapshot());
    return store.subscribe(() => {
      const next = showMessage(store.getSnapshot());
      if (next.stamp === shown.stamp && next.index === shown.index) return;
      shown = next;
      for (const frame of frames.current.values()) postToFrame(frame, src, next);
    });
  }, [src, store]);

  // A hidden proof's last answer no longer counts (the Code view keeps them: nothing is hidden).
  const shownKey = shown?.join('\n') ?? null;
  useEffect(() => {
    if (shownKey !== null) store.keepShown(shownKey === '' ? [] : shownKey.split('\n'));
  }, [shownKey, store]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || escapeBelongsElsewhere(event)) return;
      if (store.getSnapshot().selection === null) return;
      store.clear();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [store]);

  useEffect(
    () => () => {
      store.clear();
    },
    [projectId, store],
  );

  const frameRef = useCallback(
    (device: string) => {
      let ref = refs.current.get(device);
      if (ref === undefined) {
        ref = (frame) => {
          // A frame that leaves for the Code view keeps its last answer, so the inspector still
          // shows its size; a hidden device is dropped by `keepShown`, a reload in `frameLoaded`.
          if (frame === null) {
            frames.current.delete(device);
          } else {
            frames.current.set(device, frame);
          }
        };
        refs.current.set(device, ref);
      }
      return ref;
    },
    [store],
  );

  const frameLoaded = useCallback(
    (device: string) => {
      const frame = frames.current.get(device);
      if (src === null || frame === undefined) return;
      // A reloaded page lost its outline: its old answer no longer counts until it answers again.
      store.forget(device);
      postToFrame(frame, src, HELLO);
      postToFrame(frame, src, showMessage(store.getSnapshot()));
      const scale = scales.current.get(device);
      if (scale !== undefined) postToFrame(frame, src, viewMessage(scale));
    },
    [src, store],
  );

  const frameScaled = useCallback(
    (device: string, scale: number) => {
      if (scales.current.get(device) === scale) return;
      scales.current.set(device, scale);
      const frame = frames.current.get(device);
      if (src !== null && frame !== undefined) postToFrame(frame, src, viewMessage(scale));
    },
    [src],
  );

  return { frameRef, frameLoaded, frameScaled };
}
