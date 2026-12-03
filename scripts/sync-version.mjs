// The app version lives in apps/desktop/package.json, which changesets bumps. The Tauri config, the
// Cargo manifest and the lockfile entry carry the same number, so this copies it over (no flag) or
// fails when they differ (--check). Run by `pnpm version-packages`; checked by the changeset workflow.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const path = (relative) => fileURLToPath(new URL(relative, root));
const check = process.argv.includes('--check');

const { version } = JSON.parse(readFileSync(path('apps/desktop/package.json'), 'utf8'));

// Each target replaces the first match of `pattern`, whose first group is the text before the number.
const targets = [
  {
    file: 'apps/desktop/src-tauri/tauri.conf.json',
    pattern: /("version":\s*")[^"]+(")/,
  },
  {
    file: 'apps/desktop/src-tauri/Cargo.toml',
    pattern: /(\[package\][^[]*?\nversion = ")[^"]+(")/,
  },
  {
    file: 'apps/desktop/src-tauri/Cargo.lock',
    pattern: /(\[\[package\]\]\nname = "frisket"\nversion = ")[^"]+(")/,
  },
];

let drift = false;
for (const { file, pattern } of targets) {
  const text = readFileSync(path(file), 'utf8');
  if (!pattern.test(text)) {
    console.error(`sync-version: no version found in ${file}`);
    process.exit(1);
  }
  const next = text.replace(pattern, `$1${version}$2`);
  if (next === text) continue;
  if (check) {
    console.error(`sync-version: ${file} is not at ${version}`);
    drift = true;
  } else {
    writeFileSync(path(file), next);
    console.log(`sync-version: ${file} set to ${version}`);
  }
}
process.exit(drift ? 1 : 0);
