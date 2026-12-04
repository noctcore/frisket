import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PROBE = fileURLToPath(new URL('./bun-resolution.probe.ts', import.meta.url));

const hasBun = ((): boolean => {
  try {
    execFileSync('bun', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('the location guards under Bun', () => {
  // CI always has Bun (it compiles the sidecar), so a missing Bun there is a failure, not a skip.
  it.runIf(hasBun || process.env.CI === 'true')(
    'refuse every alias of home and the projects folder',
    () => {
      const output = execFileSync('bun', [PROBE], { encoding: 'utf8', timeout: 60_000 });
      const report = JSON.parse(output) as {
        bun: string | null;
        results: Record<string, string>;
        projectsFolderEntries: number;
      };
      expect(report.bun).not.toBeNull();
      expect(Object.keys(report.results).length).toBeGreaterThanOrEqual(3);
      for (const [probe, code] of Object.entries(report.results)) {
        expect({ probe, code }).toEqual({ probe, code: 'unsafe-location' });
      }
      expect(report.projectsFolderEntries).toBe(0);
    },
    90_000,
  );
});
