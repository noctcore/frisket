const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** The elements inside `root` that Tab can reach, in document order. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) => !element.hasAttribute('inert') && element.getAttribute('aria-hidden') !== 'true',
  );
}

/**
 * Keeps Tab and Shift+Tab inside `root`: from the last element Tab wraps to the first, and back.
 * Returns true when it moved focus.
 */
export function trapTab(root: HTMLElement, shift: boolean, active: Element | null): boolean {
  const items = focusableIn(root);
  const first = items[0];
  const last = items.at(-1);
  if (first === undefined || last === undefined) return false;
  const inside = active !== null && root.contains(active);
  if (shift && (active === first || !inside || active === root)) {
    last.focus();
    return true;
  }
  if (!shift && (active === last || !inside)) {
    first.focus();
    return true;
  }
  return false;
}
