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
const temp = mkdtempSync(join(tmpdir(), 'frisket-codegen-'));

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

/** The script file a package.json script runs, such as `scripts/codegen-main.ts`. */
function entryOf(script: string): string {
  const file = (manifest.scripts[script] ?? '').split(' ').find((part) => part.endsWith('.ts'));
  if (file === undefined) throw new Error(`no .ts entry in the ${script} script`);
  return join(packageRoot, file);
}

// Creating a symlink on Windows needs Developer Mode or admin rights; the guard it tests is
// gone on every OS, so macOS and Linux cover it.
describe.skipIf(process.platform === 'win32')('codegen entry', () => {
  it('runs the check when started through a symlinked path', () => {
    const link = join(temp, 'codegen-link.ts');
    symlinkSync(entryOf('codegen:check'), link);
    const output = execFileSync(process.execPath, ['--experimental-strip-types', link, '--check'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(output).toContain('generated contract files are current');
  });
});
