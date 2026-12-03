/**
 * Compiles the sidecar into one executable with `bun build --compile` and places it where Tauri's
 * `externalBin` expects it: apps/desktop/src-tauri/binaries/frisket-sidecar-<target-triple>[.exe].
 * The target triple comes from `rustc -vV`, so the name matches the Rust build on any OS.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sidecarRoot = join(here, '..');
const binaries = join(sidecarRoot, '..', 'desktop', 'src-tauri', 'binaries');

export function hostTriple(rustcOutput: string): string {
  const match = /^host: (\S+)$/m.exec(rustcOutput);
  if (match?.[1] === undefined) throw new Error('could not read the host triple from rustc -vV');
  return match[1];
}

export function sidecarFileName(triple: string): string {
  return `frisket-sidecar-${triple}${triple.includes('windows') ? '.exe' : ''}`;
}

function main(): void {
  const triple =
    process.env.TAURI_ENV_TARGET_TRIPLE ??
    hostTriple(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }));
  mkdirSync(binaries, { recursive: true });
  const outfile = join(binaries, sidecarFileName(triple));
  execFileSync(
    'bun',
    ['build', '--compile', '--minify', join(sidecarRoot, 'src', 'main.ts'), '--outfile', outfile],
    { stdio: 'inherit' },
  );
  console.log(`sidecar compiled to ${outfile}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
