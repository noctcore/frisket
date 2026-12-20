// What both showcase configs share. `light.config.mjs` and `dark.config.mjs` only choose the theme.
// The kit captures the studio UI in system Chrome (no browser download) at 1440 x 900, with the
// browser clock frozen and the time zone and locale fixed, so the same fixture data gives the
// same pixels. The studio answers from the dev-only fixture (apps/desktop/src/lib/showcase).
import { defineConfig } from '@noctcore/showcase-kit';

import { STUDIO_URL } from './servers.mjs';

/** The frozen clock of every capture; apps/desktop/src/lib/showcase/fixture-data.ts holds the same. */
export const FROZEN_NOW = '2026-12-15T10:00:00.000Z';

const ACCENT = { light: ['#f4e3ee', '#dfe6f3'], dark: ['#2a1226', '#101a2e'] };

/** The studio uses hash routes; the fixture switch rides on the query. */
const studioUrl = (path, theme, extra = '') => `${STUDIO_URL}/?showcase=${theme}${extra}#${path}`;

/** Visit a studio route with the fixture on, in the config's theme. */
const visit = (path, theme) => async (page, extra) => {
  await page.goto(studioUrl(path, theme, extra));
};

export function showcaseConfig(theme, steps, extra = {}) {
  return defineConfig({
    name: 'Frisket',
    slug: `frisket-${theme}`,
    root: '../..',
    target: { mode: 'url', url: studioUrl('/home', theme) },
    ready: '#root > *',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: theme,
    browser: {
      channel: 'chrome',
      args: [
        '--disable-gpu',
        '--force-color-profile=srgb',
        '--font-render-hinting=none',
        '--disable-lcd-text',
      ],
    },
    freeze: {
      time: FROZEN_NOW,
      timezone: 'UTC',
      network: 'local-only',
      pointer: 'parked',
      reloadPerShot: true,
    },
    shots: steps({ visit: (path) => visit(path, theme), theme }),
    frame: {
      style: 'window',
      theme,
      title: 'Frisket',
      background: { type: 'gradient', from: ACCENT[theme][0], to: ACCENT[theme][1], angle: 135 },
      padding: 56,
      radius: 12,
      quality: 90,
      maxWidth: 1600,
    },
    outputs: {
      raw: `showcase-out/raw/${theme}/{id}.png`,
      readme: `docs/screenshots/${theme}/{id}.webp`,
    },
    ...extra,
  });
}
