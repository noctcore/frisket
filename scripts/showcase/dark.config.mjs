import { showcaseConfig } from './base.mjs';
import { shots } from './shots.mjs';

// The hero banner is made from the dark captures: light text on a dark ground reads in both of
// GitHub's themes.
export default showcaseConfig('dark', shots, {
  hero: {
    layout: 'stack',
    tagline: 'A local studio where Claude agents design web projects with you.',
    logo: 'apps/desktop/src-tauri/icons/icon.png',
    shots: ['settings', 'home', 'workspace'],
    output: 'docs/screenshots/hero.webp',
    theme: 'dark',
    background: { type: 'gradient', from: '#2a1226', to: '#101a2e', angle: 135 },
  },
});
