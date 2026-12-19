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
  stack = [...stack.filter((entry) => entry !== dialog), dialog];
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
