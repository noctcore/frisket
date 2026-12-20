// `pnpm showcase`: starts the studio and the sample site, captures every view in light and dark
// with the kit, frames them for the README and renders the hero banner, then stops the servers.
// Images land in docs/screenshots. Needs Google Chrome (the kit drives it; nothing is downloaded)
// and, the first time, the network to install the sample site's packages.
// `pnpm showcase --hash` also prints a SHA-256 per image, to compare two runs.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServers } from './servers.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const kit = join(root, 'node_modules', '@noctcore', 'showcase-kit', 'dist', 'cli.js');

function run(args) {
  const result = spawnSync(process.execPath, [kit, ...args], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`showcase ${args.join(' ')} failed`);
}

async function printHashes() {
  const folder = join(root, 'docs', 'screenshots');
  for (const theme of ['light', 'dark']) {
    for (const file of (await readdir(join(folder, theme))).sort()) {
      const bytes = await readFile(join(folder, theme, file));
      console.log(`${createHash('sha256').update(bytes).digest('hex')}  ${theme}/${file}`);
    }
  }
  const hero = await readFile(join(folder, 'hero.webp'));
  console.log(`${createHash('sha256').update(hero).digest('hex')}  hero.webp`);
}

const { stop } = await startServers();
try {
  for (const theme of ['light', 'dark']) {
    run(['all', '-c', `scripts/showcase/${theme}.config.mjs`]);
  }
  run(['hero', '-c', 'scripts/showcase/dark.config.mjs']);
  if (process.argv.includes('--hash')) await printHashes();
} finally {
  stop();
}
