/**
 * Whether a finished navigation should move focus and announce the new screen. Not on the first
 * render, and not when leaving the start route: that is the boot check handing over to the screen
 * a reload or a deep link asked for, which the person did not just choose. Only a new path counts;
 * a search change (a rail panel, a settings section) stays on the same screen.
 */
export function isScreenChange(previous: string | undefined, next: string): boolean {
  return previous !== undefined && previous !== '/' && previous !== next;
}

/**
 * Moves focus to the new screen's h1, or to the main landmark when it has none, and returns the
 * title to announce. Leaves focus alone while a modal dialog is open: the dialog owns it, and
 * gives it back on close.
 */
export function focusScreen(doc: Document = document): string {
  const main = doc.querySelector<HTMLElement>('main#main');
  const heading = main?.querySelector<HTMLElement>('h1') ?? null;
  const title = heading?.textContent.trim() ?? '';
  if (doc.querySelector('dialog[open]') === null) {
    (heading ?? main)?.focus({ preventScroll: false });
  }
  return title;
}
