import { defineConfig } from 'vitest/config';

// Logic tests run in node; component tests opt into a DOM with `@vitest-environment happy-dom`.
// Stylesheets are stubbed in tests, except `?raw` imports, which tests read as text.
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./src/test-setup.ts'],
    css: { include: [/\.css\?raw$/] },
  },
});
