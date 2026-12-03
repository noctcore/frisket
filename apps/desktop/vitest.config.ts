import { defineConfig } from 'vitest/config';

// Logic tests run in node; component tests opt into a DOM with `@vitest-environment happy-dom`.
export default defineConfig({ test: { environment: 'node', setupFiles: ['./src/test-setup.ts'] } });
