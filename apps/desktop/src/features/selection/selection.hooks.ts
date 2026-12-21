import {
  type ProofCapturedMessage,
  type ProofPin,
  PROOF_MESSAGE_MAX_SCALE,
  PROOF_MESSAGE_MIN_SCALE,
  PROOF_MESSAGE_VERSION,
  type ProofShellMessage,
} from '@frisket/contracts';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { acceptProofMessage, HELLO, postToFrame } from './proof-message-gate.ts';
import {
  type OverlayProtocolStore,
  OVERLAY_ANSWER_MS,
  overlayProtocolStore,
} from './overlay-protocol.ts';
import { pinKey, type PinRects, type PinRectsStore, pinRectsStore } from './pin-rects.ts';
import {
  type Selection,
  type SelectionState,
  type SelectionStore,
  selectionStore,
} from './selection-store.ts';

/** What is selected and where each proof shows it. */
export function useSelection(store: SelectionStore = selectionStore): SelectionState {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** Where each proof shows each element a comment is pinned to. */
export function usePinRects(store: PinRectsStore = pinRectsStore): PinRects {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** The element a capture asks about, and the proof that is asked first. */
export type CaptureTarget = Pick<Selection, 'stamp' | 'index' | 'device'>;

type ShowMessage = Extract<ProofShellMessage, { type: 'show' }>;

const pinsMessage = (pins: readonly ProofPin[]): ProofShellMessage => ({
  frisket: PROOF_MESSAGE_VERSION,
  type: 'pins',
  pins: [...pins],
});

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

/** How long a proof has to answer a capture before the request goes without it. */
export const CAPTURE_TIMEOUT_MS = 4_000;

/** Why a command goes without what a capture would have given, in the words the chip shows. */
export const CAPTURE_NOTES = {
  closed: 'The preview was closed, so no crop was taken.',
  hidden: 'No shown proof had the element, so no crop was taken.',
  timeout: 'The proof did not answer in time, so no crop was taken.',
} as const;

/** What a capture found: the proof's answer, or why there is none. */
export type CaptureOutcome =
  | { readonly kind: 'captured'; readonly message: ProofCapturedMessage }
  | { readonly kind: 'none'; readonly note: string };

/**
 * Hands a proof's capture answer to the capture that asked for it. The id comes from the page, so
 * it is compared with the ids this shell made rather than used to look one up.
 */
function answerCapture(
  waiting: ReadonlyMap<string, (device: string, message: ProofCapturedMessage) => void>,
  device: string,
  message: ProofCapturedMessage,
): void {
  for (const [id, answer] of waiting) {
    if (id === message.id) answer(device, message);
  }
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
export function escapeBelongsElsewhere(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(OWN_ESCAPE) != null) return true;
  return document.querySelector(OPEN_LAYER) !== null;
}

const modeMessage = (select: boolean): ProofShellMessage => ({
  frisket: PROOF_MESSAGE_VERSION,
  type: 'mode',
  select,
});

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
  /** The elements comments are pinned to; every frame reports where they are. */
  pins: readonly ProofPin[] = [],
  pinStore: PinRectsStore = pinRectsStore,
  /** Whether selecting is on; off, a frame is told so, a `select` from it is dropped and nothing stays selected. */
  selecting = false,
  protocol: OverlayProtocolStore = overlayProtocolStore,
): ProofSelection & {
  /**
   * Asks the proof that shows the element (the selection, or a pinned one) for its detail and
   * crop. Resolves with the answer, or with why there is none (the preview is closed, no proof
   * shows it, no answer in time); never rejects.
   */
  readonly capture: (target: CaptureTarget) => Promise<CaptureOutcome>;
} {
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const refs = useRef(new Map<string, (frame: HTMLIFrameElement | null) => void>());
  const scales = useRef(new Map<string, number>());
  /** Captures waiting for their answer, by id; each takes only an answer from its own proof. */
  const captures = useRef(
    new Map<string, (device: string, message: ProofCapturedMessage) => void>(),
  );
  const captureCount = useRef(0);
  const selectingNow = useRef(selecting);
  selectingNow.current = selecting;

  useEffect(() => {
    if (src === null) return undefined;
    const waiting = captures.current;
    const onMessage = (event: MessageEvent) => {
      const accepted = acceptProofMessage(
        event,
        src,
        frames.current,
        selectingNow.current,
        protocol.getSnapshot().legacy,
      );
      if (accepted === null) return;
      const { device, message } = accepted;
      if (message.type === 'select') store.select(device, message);
      else if (message.type === 'rect') store.reportRect(device, message);
      else if (message.type === 'captured') answerCapture(waiting, device, message);
      else if (message.type === 'pinRects') pinStore.report(device, message);
      else if (message.type === 'ready') protocol.markCurrent(device);
      else store.clear();
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [src, store, pinStore, protocol]);

  // Every proof is told whether selecting is on; turning it off also clears the selection.
  useEffect(() => {
    if (!selecting) store.clear();
    if (src === null) return;
    const message = modeMessage(selecting);
    for (const frame of frames.current.values()) postToFrame(frame, src, message);
  }, [src, selecting, store]);

  // Every proof keeps track of the pinned elements; the list goes again when it changes.
  const pinsKey = pins.map((pin) => pinKey(pin.stamp, pin.index)).join('\n');
  const pinsNow = useRef(pins);
  pinsNow.current = pins;
  useEffect(() => {
    if (src === null) return;
    const message = pinsMessage(pinsNow.current);
    for (const frame of frames.current.values()) postToFrame(frame, src, message);
  }, [src, pinsKey]);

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
    if (shownKey === null) return;
    const devices = shownKey === '' ? [] : shownKey.split('\n');
    store.keepShown(devices);
    pinStore.keepShown(devices);
  }, [shownKey, store, pinStore]);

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
      pinStore.clear();
      protocol.clear();
    },
    [projectId, store, pinStore, protocol],
  );

  // A proof that loaded and did not answer hello in time runs an older overlay.
  const answerTimers = useRef(new Map<string, number>());
  useEffect(() => {
    const timers = answerTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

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
      pinStore.forget(device);
      protocol.reset(device);
      window.clearTimeout(answerTimers.current.get(device));
      answerTimers.current.set(
        device,
        window.setTimeout(() => {
          answerTimers.current.delete(device);
          protocol.markLegacy(device);
        }, OVERLAY_ANSWER_MS),
      );
      postToFrame(frame, src, HELLO);
      postToFrame(frame, src, modeMessage(selectingNow.current));
      postToFrame(frame, src, showMessage(store.getSnapshot()));
      if (pinsNow.current.length > 0) postToFrame(frame, src, pinsMessage(pinsNow.current));
      const scale = scales.current.get(device);
      if (scale !== undefined) postToFrame(frame, src, viewMessage(scale));
    },
    [src, store, pinStore, protocol],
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

  const capture = useCallback(
    (selection: CaptureTarget): Promise<CaptureOutcome> => {
      const none = (note: string) => Promise.resolve<CaptureOutcome>({ kind: 'none', note });
      if (src === null || frames.current.size === 0) return none(CAPTURE_NOTES.closed);
      // The proof that was clicked, else any proof that shows the element now: the selection's
      // answers for the selected element, the pins' answers for a pinned one.
      const selected = store.getSnapshot();
      const isSelected =
        selected.selection?.stamp === selection.stamp &&
        selected.selection.index === selection.index;
      const key = pinKey(selection.stamp, selection.index);
      const pinned = pinStore.getSnapshot();
      const shows = (id: string): boolean =>
        isSelected ? selected.rects.get(id) != null : pinned.get(id)?.get(key) != null;
      const device = [selection.device, ...frames.current.keys()].find(
        (id) => frames.current.has(id) && shows(id),
      );
      const frame = device === undefined ? undefined : frames.current.get(device);
      if (device === undefined || frame === undefined) return none(CAPTURE_NOTES.hidden);
      captureCount.current += 1;
      const id = `capture-${String(captureCount.current)}`;
      const waiting = captures.current;
      return new Promise((resolve) => {
        const timer = window.setTimeout(() => {
          waiting.delete(id);
          resolve({ kind: 'none', note: CAPTURE_NOTES.timeout });
        }, CAPTURE_TIMEOUT_MS);
        waiting.set(id, (from, message) => {
          // Only the asked proof's answer about the asked element counts.
          if (from !== device || message.stamp !== selection.stamp) return;
          if (message.index !== selection.index) return;
          window.clearTimeout(timer);
          waiting.delete(id);
          resolve({ kind: 'captured', message });
        });
        postToFrame(frame, src, {
          frisket: PROOF_MESSAGE_VERSION,
          type: 'capture',
          id,
          stamp: selection.stamp,
          index: selection.index,
        });
      });
    },
    [src, store, pinStore],
  );

  return { frameRef, frameLoaded, frameScaled, capture };
}
