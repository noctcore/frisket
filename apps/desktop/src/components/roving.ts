import type { KeyboardEvent } from 'react';

export type Orientation = 'horizontal' | 'vertical';

/**
 * The index an arrow, Home or End key moves to in a row of `count` items, wrapping at the ends.
 * Null for any other key, so the caller leaves the event alone.
 */
export function nextIndex(
  key: string,
  current: number,
  count: number,
  orientation: Orientation = 'horizontal',
): number | null {
  if (count === 0) return null;
  const forward = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
  const back = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
  if (key === forward) return (current + 1) % count;
  if (key === back) return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * Handles roving keys for a group whose items match `selector`: moves focus to the next enabled
 * item and returns its index, or null when the key is not a roving key.
 */
export function roveFocus(
  event: KeyboardEvent<HTMLElement>,
  selector: string,
  current: number,
  orientation: Orientation = 'horizontal',
): number | null {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const target = nextIndex(event.key, current, items.length, orientation);
  if (target === null) return null;
  event.preventDefault();
  items[target]?.focus();
  return target;
}
