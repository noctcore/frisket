import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

/**
 * `#landing-plugins` is the landing template's `frisket/plugins.ts`. Its `vite` and `magic-string`
 * imports resolve from the template's own `node_modules` only after an install there, so the
 * source stamp tests point them at this package's copies, pinned to the template's exact versions,
 * and the gate runs the tests on every OS without installing the template.
 */
const own = (specifier: string) => fileURLToPath(import.meta.resolve(specifier));
const landingPlugins = fileURLToPath(
  new URL('../../templates/landing/frisket/plugins.ts', import.meta.url),
);

export default defineConfig({
  resolve: {
    alias: [
      { find: /^vite$/, replacement: own('vite') },
      { find: /^magic-string$/, replacement: own('magic-string') },
      { find: /^#landing-plugins$/, replacement: landingPlugins },
    ],
  },
});
