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
  test: {
    // A template write checks the identity of every folder it made before each file, and the
    // stamp tests load vite. The gate runs every package's tests at once, and on a loaded Windows
    // runner one template write took longer than the 5 s default.
    testTimeout: 30_000,
  },
});
