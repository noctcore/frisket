import type { PluginOption } from 'vite';

/**
 * The build hooks Frisket adds to this app. Frisket owns this file: it is where the source
 * location stamps for click to select are added, so components never carry them by hand.
 */
export function frisketPlugins(): PluginOption[] {
  return [];
}
