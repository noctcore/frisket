/**
 * The selection overlay joins the page on the dev server only. A tiny app with the template's
 * Frisket plugins is served and built with this package's `vite` (pinned to the template's
 * version): the served page loads the overlay, the production build has no trace of it. The
 * template smoke test checks the same on the real template build.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ServerResponse } from 'node:http';

import { build, type Connect, createServer, type Plugin } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  APP_ORIGINS,
  frisketPlugins,
  OVERLAY_MODULE,
  selectionOverlay,
  studioOrigins,
} from '#landing-plugins';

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

  it('lets only the studio origins frame the dev server and talk to the overlay', async () => {
    const origins = [...APP_ORIGINS, 'http://127.0.0.1:5403'];
    const plugin = selectionOverlay({ FRISKET_STUDIO_ORIGIN: 'http://127.0.0.1:5403' }) as Plugin;
    // The header: the plugin's middleware, run the way the dev server runs it for every request.
    const middlewares: Connect.NextHandleFunction[] = [];
    const configure = plugin.configureServer as (server: unknown) => void;
    configure({
      middlewares: { use: (handler: Connect.NextHandleFunction) => middlewares.push(handler) },
    });
    const headers = new Map<string, unknown>();
    let passed = 0;
    for (const handler of middlewares) {
      handler(
        {} as unknown as Connect.IncomingMessage,
        {
          setHeader: (name: string, value: unknown) => headers.set(name, value),
        } as unknown as ServerResponse,
        () => {
          passed += 1;
        },
      );
    }
    expect([...headers]).toEqual([
      ['Content-Security-Policy', `frame-ancestors ${origins.join(' ')}`],
    ]);
    expect(passed).toBe(1);
    // The page: the overlay is told the same origins.
    const server = await createServer({
      ...config(),
      plugins: [plugin],
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    try {
      const html = await server.transformIndexHtml('/', INDEX);
      expect(html).toContain(`installOverlay(window, ${JSON.stringify(origins)})`);
    } finally {
      await server.close();
    }
  });

  it('takes only exact loopback http origins from the environment', () => {
    expect(studioOrigins({})).toEqual(APP_ORIGINS);
    expect(
      studioOrigins({
        FRISKET_STUDIO_ORIGIN: [
          ' http://127.0.0.1:5403 ',
          'http://localhost:5403',
          'http://*.test',
          'https://a.test',
          'http://a.test:5403',
          'https://127.0.0.1:5403',
          'http://127.0.0.1:5403/path',
          'http://127.0.0.1:5403/',
          'http://user@localhost:1',
          '*',
          'javascript:alert(1)',
        ].join(' '),
      }),
    ).toEqual([...APP_ORIGINS, 'http://127.0.0.1:5403', 'http://localhost:5403']);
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
