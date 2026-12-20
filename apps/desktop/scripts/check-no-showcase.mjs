// Run after `vite build`: the dev-only showcase fixture must not be in the production bundle.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
// The fixture transport's name, the storage key of its mode and the sample project it shows.
const MARKERS = ['showcase-fixture', 'frisket:showcase', 'Ledgerly'];

async function* files(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.(js|css|html|map)$/.test(entry.name)) yield path;
  }
}

const found = [];
for await (const path of files(dist)) {
  const text = await readFile(path, 'utf8');
  for (const marker of MARKERS) if (text.includes(marker)) found.push(`${path}: ${marker}`);
}
if (found.length > 0) {
  console.error(`The showcase fixture is in the production build:\n${found.join('\n')}`);
  process.exit(1);
}
console.log('no showcase fixture in the production build');
