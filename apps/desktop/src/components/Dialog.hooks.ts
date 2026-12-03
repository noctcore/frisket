import {
  type KeyboardEvent,
  type RefObject,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useRef,
} from 'react';

import { focusableIn, trapTab } from './focusable.ts';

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
 * Drives a native modal dialog from React state: opens it in the top layer, moves focus in, keeps
 * Tab inside, closes on Escape through `onClose`, and gives focus back to what had it before.
 */
export function useModalDialog(open: boolean, onClose: () => void): ModalDialog {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!open || dialog === null) return undefined;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openModal(dialog);
    initialFocus(dialog).focus();
    return () => {
      closeModal(dialog);
      if (previous?.isConnected === true) previous.focus();
    };
  }, [open]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDialogElement>) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (
        event.key === 'Tab' &&
        trapTab(event.currentTarget, event.shiftKey, document.activeElement)
      ) {
        event.preventDefault();
      }
    },
    [onClose],
  );

  // The browser's own Escape handling would close the dialog behind React's back; route it.
  const onCancel = useCallback(
    (event: SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      onClose();
    },
    [onClose],
  );

  return { ref, onKeyDown, onCancel };
}
