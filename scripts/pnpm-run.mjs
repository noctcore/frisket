// Runs one root package script through the pnpm that started the gate.
// The harness starts check commands without a shell, and on Windows `pnpm`
// is a .cmd shim that cannot be started that way. Running pnpm's own entry
// file with the current Node works the same on every OS.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const name = process.argv[2];
const scripts =
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts ?? {};

if (typeof name !== 'string' || !Object.hasOwn(scripts, name)) {
  console.error(`pnpm-run: unknown script "${String(name)}"`);
  process.exit(2);
}

const pnpmEntry = process.env.npm_execpath;
const result =
  typeof pnpmEntry === 'string' && pnpmEntry.length > 0
    ? spawnSync(process.execPath, [pnpmEntry, 'run', name], { stdio: 'inherit' })
    : spawnSync('pnpm', ['run', name], { stdio: 'inherit' });

if (result.error) {
  console.error(
    `pnpm-run: could not start pnpm (${result.error.message}). Run the gate with "pnpm gate".`,
  );
  process.exit(1);
}
process.exit(result.status ?? 1);
