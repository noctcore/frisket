import type { ProviderDetection } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { canContinue, cliStatus } from './cli-status.ts';
import DETECTED from './fixtures/claude-detections.json';
import { detectOs } from './install-commands.ts';

const READY: ProviderDetection = {
  providerId: 'claude',
  displayName: 'Claude Code',
  installed: true,
  executablePath: '/usr/local/bin/claude',
  version: '2.1.4',
  auth: 'logged-in',
  authMethod: 'claude.ai',
  problems: [],
};

describe('cliStatus', () => {
  it('maps every detection shape to one status', () => {
    expect(cliStatus(undefined)).toBe('missing');
    expect(cliStatus({ ...READY, installed: false, auth: 'unknown' })).toBe('missing');
    expect(cliStatus({ ...READY, problems: ['claude 1.0.0 is older than 2.1.0'] })).toBe(
      'outdated',
    );
    expect(cliStatus({ ...READY, auth: 'logged-out' })).toBe('signed-out');
    expect(cliStatus({ ...READY, auth: 'unknown' })).toBe('login-unknown');
    expect(cliStatus(READY)).toBe('ready');
  });

  it.each([
    ['missing', 'missing'],
    ['ready', 'ready'],
    ['signedOut', 'signed-out'],
    ['loginUnknown', 'login-unknown'],
    ['outdated', 'outdated'],
    ['outdatedSignedOut', 'outdated'],
    ['versionUnreadable', 'outdated'],
  ] as const)('the real detector output %s reads as %s', (name, expected) => {
    const detection: ProviderDetection = DETECTED[name];
    expect(cliStatus(detection)).toBe(expected);
  });

  it('lets the person continue only when the CLI can run prompts or nobody can tell', () => {
    expect(canContinue('ready')).toBe(true);
    expect(canContinue('login-unknown')).toBe(true);
    expect(canContinue('missing')).toBe(false);
    expect(canContinue('outdated')).toBe(false);
    expect(canContinue('signed-out')).toBe(false);
  });
});

describe('detectOs', () => {
  it('reads the platform string', () => {
    expect(detectOs('MacIntel')).toBe('macos');
    expect(detectOs('macOS')).toBe('macos');
    expect(detectOs('darwin')).toBe('macos');
    expect(detectOs('Win32')).toBe('windows');
    expect(detectOs('Windows')).toBe('windows');
    expect(detectOs('Linux x86_64')).toBe('linux');
    expect(detectOs('')).toBe('linux');
  });
});
