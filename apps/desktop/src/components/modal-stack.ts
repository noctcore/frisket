import { useSyncExternalStore } from 'react';

/**
 * The open modal dialogs, oldest first. A modal dialog makes everything outside it inert, so
 * layers that must stay usable while one is open (the toast region) render into the top one.
 */
let stack: readonly HTMLDialogElement[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function pushModal(dialog: HTMLDialogElement): void {
  const rest = stack.filter((entry) => entry !== dialog);
  // Child effects run before parent effects, so a dialog nested in this one may already be
  // here: this one goes below the first it contains, keeping the stack in document order.
  const inner = rest.findIndex((entry) => dialog.contains(entry));
  stack =
    inner === -1 ? [...rest, dialog] : [...rest.slice(0, inner), dialog, ...rest.slice(inner)];
  emit();
}

export function popModal(dialog: HTMLDialogElement): void {
  stack = stack.filter((entry) => entry !== dialog);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function topModal(): HTMLDialogElement | null {
  return stack.at(-1) ?? null;
}

/** The topmost open modal dialog, or null when none is open. */
export function useTopModal(): HTMLDialogElement | null {
  return useSyncExternalStore(subscribe, topModal, () => null);
}
