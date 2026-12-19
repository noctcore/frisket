import {
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useRef,
} from 'react';

import { focusableIn, trapTab } from './focusable.ts';
import { popModal, pushModal } from './modal-stack.ts';

export interface ModalDialog {
  readonly ref: RefObject<HTMLDialogElement | null>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLDialogElement>) => void;
  readonly onCancel: (event: SyntheticEvent<HTMLDialogElement>) => void;
}

function openModal(dialog: HTMLDialogElement) {
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function closeModal(dialog: HTMLDialogElement) {
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

/** First `[data-autofocus]` element, else the first focusable one, else the dialog itself. */
function initialFocus(dialog: HTMLDialogElement): HTMLElement {
  return dialog.querySelector<HTMLElement>('[data-autofocus]') ?? focusableIn(dialog)[0] ?? dialog;
}

/**
 * Where focus lands on close when the element that opened the dialog is gone (a deleted row, a
 * replaced screen): the caller's fallback, else the `<main>` landmark (focusable through its
 * tabindex, as the skip link target), else the document body.
 */
function returnTarget(
  previous: HTMLElement | null,
  fallback: RefObject<HTMLElement | null> | undefined,
): HTMLElement | null {
  if (previous?.isConnected === true) return previous;
  const preferred = fallback?.current;
  if (preferred?.isConnected === true) return preferred;
  return document.querySelector<HTMLElement>('main[tabindex]');
}

/**
 * Drives a native modal dialog from React state: opens it in the top layer, moves focus in, keeps
 * Tab inside, closes on Escape through `onClose`, and gives focus back to what had it before.
 */
export function useModalDialog(
  open: boolean,
  onClose: () => void,
  fallbackFocus?: RefObject<HTMLElement | null>,
): ModalDialog {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!open || dialog === null) return undefined;
    let previous: HTMLElement | null = null;
    let cancelled = false;
    let shown = false;
    const show = () => {
      if (cancelled || !dialog.isConnected) return;
      shown = true;
      // Taken on the real open, so a deferred inner dialog gives focus back to what the outer
      // one had focused, not to the opener behind the outer modal.
      previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      openModal(dialog);
      pushModal(dialog);
      initialFocus(dialog).focus();
    };
    // Child effects run before parent effects. A dialog nested in dialogs that are not open yet
    // waits one microtask per closed ancestor, so showModal runs outer first (depth d opens in
    // round d): the native top layer then matches document order and the modal stack is pushed on
    // the real open. Bounded by the count, so a hand-written closed wrapper cannot loop.
    let rounds = 0;
    for (
      let ancestor = dialog.parentElement?.closest('dialog');
      ancestor;
      ancestor = ancestor.parentElement?.closest('dialog')
    ) {
      if (!ancestor.open) rounds += 1;
    }
    const wait = (left: number) => {
      if (left === 0) show();
      else
        queueMicrotask(() => {
          wait(left - 1);
        });
    };
    wait(rounds);
    return () => {
      cancelled = true;
      if (!shown) return;
      popModal(dialog);
      closeModal(dialog);
      // With no target at all the browser drops focus to the body on its own.
      returnTarget(previous, fallbackFocus)?.focus({ preventScroll: true });
    };
    // Pass a stable ref (useRef) as the fallback: a new object each render reopens the dialog.
  }, [open, fallbackFocus]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDialogElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      if (!trapTab(event.currentTarget, event.shiftKey, document.activeElement)) return;
      event.preventDefault();
      // The outer dialog's trap must not run on the same Tab.
      event.stopPropagation();
    },
    [onClose],
  );

  // The browser's own Escape handling would close the dialog behind React's back; route it.
  const onCancel = useCallback(
    (event: SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      // React bubbles the synthetic cancel through React ancestors: keep an outer dialog open.
      event.stopPropagation();
      onClose();
    },
    [onClose],
  );

  return { ref, onKeyDown, onCancel };
}
