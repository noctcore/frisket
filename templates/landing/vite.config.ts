import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import { frisketPlugins } from './frisket/plugins.ts';

// Frisket's own plugins run first, so they see the source exactly as it is written.
export default defineConfig({
  plugins: [...frisketPlugins(), react(), tailwindcss()],
});
