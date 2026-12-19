/** The start route, which the boot check passes through on its way to the real screen. */
const START_ROUTE = '/';

/**
 * Whether a finished navigation should move focus and announce the new screen. Not on the first
 * render, not when arriving at the start route (a stop on the way, named by nothing), and not when
 * leaving it for the screen a reload or a deep link asked for: that is the boot check handing
 * over, which the person did not just choose. Leaving it after a person-started trip through it
 * (first boot's Continue) does count: `lastScreen`, the last screen shown before the start route,
 * is what tells the two apart. Only a new path counts; a search change (a rail panel, a settings
 * section) stays on the same screen.
 */
export function isScreenChange(
  previous: string | undefined,
  next: string,
  lastScreen?: string,
): boolean {
  if (previous === undefined || next === START_ROUTE) return false;
  if (previous === START_ROUTE) return lastScreen !== undefined;
  return previous !== next;
}

/**
 * Whether `heading` can take focus: an h1 only does with a tabindex (an unfocusable one ignores
 * focus()).
 */
function canFocus(heading: HTMLElement | null): heading is HTMLElement {
  return heading?.hasAttribute('tabindex') === true;
}

/**
 * Moves focus to the new screen's h1, or to the main landmark when it has none or cannot take
 * focus, and returns the title to announce. Leaves focus alone while a modal dialog is open: the
 * dialog owns it, and gives it back on close.
 */
export function focusScreen(doc: Document = document): string {
  const main = doc.querySelector<HTMLElement>('main#main');
  const heading = main?.querySelector<HTMLElement>('h1') ?? null;
  const title = heading?.textContent.trim() ?? '';
  if (doc.querySelector('dialog[open]') === null) {
    (canFocus(heading) ? heading : main)?.focus({ preventScroll: false });
  }
  return title;
}
