import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { ProviderDetection } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import type { CommandResult, CommandRunner } from '../process/command-runner.ts';
import { detectClaude } from './detect.ts';

/**
 * The desktop cannot import providers, yet its first boot and boot decision must read what this
 * detector really returns. So the detector's output for each CLI state is kept as a fixture the
 * desktop tests load, and this test fails when the detector and the fixture drift apart.
 * Regenerate with `FRISKET_UPDATE_FIXTURES=1 pnpm --filter @frisket/providers test detect-fixture`.
 */
const FIXTURE = fileURLToPath(
  new URL(
    '../../../../apps/desktop/src/features/first-boot/fixtures/claude-detections.json',
    import.meta.url,
  ),
);

const ok = (stdout: string): CommandResult => ({ exitCode: 0, stdout, stderr: '' });
const failed: CommandResult = { exitCode: 1, stdout: '', stderr: 'error' };

function runner(version: CommandResult, auth: CommandResult): CommandRunner {
  return (_program, args) => Promise.resolve(args[0] === '--version' ? version : auth);
}

const SIGNED_IN = ok('{"loggedIn":true,"authMethod":"claude.ai"}');
const SIGNED_OUT: CommandResult = { exitCode: 1, stdout: '{"loggedIn":false}', stderr: '' };
const CURRENT = ok('2.1.4 (Claude Code)');
const OLD = ok('1.0.3 (Claude Code)');

const STATES: Record<string, { locate: () => string | null; runner: CommandRunner }> = {
  missing: { locate: () => null, runner: runner(failed, failed) },
  ready: { locate: () => '/usr/local/bin/claude', runner: runner(CURRENT, SIGNED_IN) },
  signedOut: { locate: () => '/usr/local/bin/claude', runner: runner(CURRENT, SIGNED_OUT) },
  loginUnknown: { locate: () => '/usr/local/bin/claude', runner: runner(CURRENT, failed) },
  outdated: { locate: () => '/usr/local/bin/claude', runner: runner(OLD, SIGNED_IN) },
  outdatedSignedOut: { locate: () => '/usr/local/bin/claude', runner: runner(OLD, SIGNED_OUT) },
  versionUnreadable: { locate: () => '/usr/local/bin/claude', runner: runner(failed, SIGNED_IN) },
};

async function detectAll(): Promise<Record<string, ProviderDetection>> {
  const entries = await Promise.all(
    Object.entries(STATES).map(async ([name, deps]) => [name, await detectClaude(deps)] as const),
  );
  return Object.fromEntries(entries);
}

describe('the desktop detection fixture', () => {
  it('matches what detectClaude returns for each CLI state', async () => {
    const actual = await detectAll();
    if (process.env.FRISKET_UPDATE_FIXTURES === '1') {
      writeFileSync(FIXTURE, `${JSON.stringify(actual, null, 2)}\n`);
    }
    const stored = JSON.parse(readFileSync(FIXTURE, 'utf8')) as unknown;
    expect(stored).toEqual(actual);
  });
});
