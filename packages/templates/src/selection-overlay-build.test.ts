/**
 * The selection overlay joins the page on the dev server only. A tiny app with the template's
 * Frisket plugins is served and built with this package's `vite` (pinned to the template's
 * version): the served page loads the overlay, the production build has no trace of it. The
 * template smoke test checks the same on the real template build.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { frisketPlugins, OVERLAY_MODULE } from '#landing-plugins';

const INDEX =
  '<!doctype html><html><body><script type="module" src="/main.js"></script></body></html>';

let root = '';

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'frisket-overlay-'));
  await writeFile(join(root, 'index.html'), INDEX);
  await writeFile(join(root, 'main.js'), 'document.body.append("page");\n');
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const config = () => ({
  root,
  configFile: false as const,
  logLevel: 'silent' as const,
  plugins: frisketPlugins(),
});

describe('selection overlay injection', () => {
  it('adds the overlay to the page the dev server serves', async () => {
    const server = await createServer({
      ...config(),
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    try {
      const html = await server.transformIndexHtml('/', INDEX);
      expect(html).toContain(`import { installOverlay } from "${OVERLAY_MODULE}"`);
    } finally {
      await server.close();
    }
  });

  it('leaves the overlay out of a production build', async () => {
    const outDir = join(root, 'dist');
    await build({ ...config(), build: { outDir, emptyOutDir: true } });
    const assets = await readdir(join(outDir, 'assets'));
    const files = await Promise.all([
      readFile(join(outDir, 'index.html'), 'utf8'),
      ...assets.map((file) => readFile(join(outDir, 'assets', file), 'utf8')),
    ]);
    expect(files.join('\n')).toContain('page');
    expect(
      files.filter((text) => /installOverlay|frisket\/overlay|frisket-overlay/.test(text)),
    ).toEqual([]);
  });
});
