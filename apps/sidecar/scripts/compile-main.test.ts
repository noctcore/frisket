import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const temp = mkdtempSync(join(tmpdir(), 'frisket-compile-'));

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

// Creating a symlink on Windows needs Developer Mode or admin rights; the guard it tests is
// gone on every OS, so macOS and Linux cover it.
describe.skipIf(process.platform === 'win32')('compile entry', () => {
  it('runs when started through a symlinked path', () => {
    const file = (manifest.scripts.build ?? '').split(' ').find((part) => part.endsWith('.ts'));
    expect(file).toBeDefined();
    const link = join(temp, 'compile-link.ts');
    symlinkSync(join(packageRoot, file ?? ''), link);
    const output = execFileSync(
      process.execPath,
      ['--experimental-strip-types', link, '--dry-run'],
      {
        encoding: 'utf8',
        env: { ...process.env, TAURI_ENV_TARGET_TRIPLE: 'x86_64-pc-windows-msvc' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    expect(output).toContain('frisket-sidecar-x86_64-pc-windows-msvc.exe');
  });
});
