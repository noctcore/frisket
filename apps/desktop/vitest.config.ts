import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// Logic tests run in node; component tests opt into a DOM with `@vitest-environment happy-dom`.
// Stylesheets are stubbed in tests, except `?raw` imports, which tests read as text.
// `landing-template-overlay` is the landing template's selection overlay (`frisket/overlay.ts`):
// the shell tests run it against the message schema the shell accepts, so the two cannot drift.
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^landing-template-overlay$/,
        replacement: fileURLToPath(
          new URL('../../templates/landing/frisket/overlay.ts', import.meta.url),
        ),
      },
    ],
  },
  test: {
    environment: 'node',
    setupFiles: ['./src/test-setup.ts'],
    css: { include: [/\.css\?raw$/] },
  },
});
