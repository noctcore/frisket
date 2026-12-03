import type { Theme } from '@frisket/contracts';

/**
 * Pins the theme on the root: `light` or `dark` set `[data-theme]`, which the tokens read;
 * `system` removes it so the tokens follow the OS.
 */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
}
