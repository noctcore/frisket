import { DEFAULT_SETTINGS, type ProviderDetection, type Settings } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { DETECTED } from '../features/first-boot/fixtures/claude-detections.ts';
import { bootRoute, bootState } from './boot.ts';

const READY_CLI: ProviderDetection = {
  providerId: 'claude',
  displayName: 'Claude Code',
  installed: true,
  executablePath: '/usr/local/bin/claude',
  version: '2.1.4',
  auth: 'logged-in',
  authMethod: 'claude.ai',
  problems: [],
};
// The real settings type, so a change to its shape that breaks the boot decision fails here.
const ONBOARDED: Settings = {
  ...DEFAULT_SETTINGS,
  projectsFolder: '/Users/ada/Projects',
  onboarded: true,
};

describe('bootState', () => {
  it('CLI missing: not installed, failed detection, or not detected at all goes to first boot', () => {
    const missing = { ...READY_CLI, installed: false, version: undefined };
    expect(bootState({ providers: [missing], settings: ONBOARDED })).toBe('cli-missing');
    expect(bootState({ providers: null, settings: ONBOARDED })).toBe('cli-missing');
    expect(bootState({ providers: [], settings: ONBOARDED })).toBe('cli-missing');
    expect(bootRoute({ providers: null, settings: ONBOARDED })).toBe('/first-boot');
  });

  it('a CLI that reports a problem (too old) counts as missing', () => {
    const old = { ...READY_CLI, version: '1.0.2', problems: ['Claude Code 1.0.2 is below 2.0.0'] };
    expect(bootState({ providers: [old], settings: ONBOARDED })).toBe('cli-missing');
  });

  it('signed out: installed but logged out goes to first boot, even when onboarded', () => {
    const out = { ...READY_CLI, auth: 'logged-out' as const, authMethod: undefined };
    expect(bootState({ providers: [out], settings: ONBOARDED })).toBe('signed-out');
    expect(bootRoute({ providers: [out], settings: ONBOARDED })).toBe('/first-boot');
  });

  it('not onboarded: a usable CLI with no settings or onboarding not finished goes to onboarding', () => {
    expect(bootState({ providers: [READY_CLI], settings: null })).toBe('not-onboarded');
    const noFolder = { ...ONBOARDED, onboarded: false };
    expect(bootState({ providers: [READY_CLI], settings: noFolder })).toBe('not-onboarded');
    expect(bootRoute({ providers: [READY_CLI], settings: null })).toBe('/onboarding');
    // Onboarded without a projects folder (an edited file) cannot reach home either.
    const noFolderSaved = { ...ONBOARDED, projectsFolder: null };
    expect(bootState({ providers: [READY_CLI], settings: noFolderSaved })).toBe('not-onboarded');
  });

  it('ready: a usable CLI and finished onboarding goes home', () => {
    expect(bootState({ providers: [READY_CLI], settings: ONBOARDED })).toBe('ready');
    expect(bootRoute({ providers: [READY_CLI], settings: ONBOARDED })).toBe('/home');
  });

  it('an unknown login does not lock the person out', () => {
    const unknown = { ...READY_CLI, auth: 'unknown' as const };
    expect(bootState({ providers: [unknown], settings: ONBOARDED })).toBe('ready');
  });

  it.each([
    ['ready', 'ready'],
    ['signedOut', 'signed-out'],
    ['loginUnknown', 'ready'],
    ['outdated', 'cli-missing'],
    ['outdatedSignedOut', 'cli-missing'],
    ['versionUnreadable', 'cli-missing'],
    ['missing', 'cli-missing'],
  ] as const)('the real detector output %s boots as %s', (name, expected) => {
    expect(bootState({ providers: [DETECTED[name]], settings: ONBOARDED })).toBe(expected);
  });

  it('reads the provider the settings name, not the first one listed', () => {
    const codex = { ...READY_CLI, providerId: 'codex', displayName: 'Codex', installed: false };
    const settings = { ...ONBOARDED, defaultProviderId: 'codex' };
    expect(bootState({ providers: [READY_CLI, codex], settings })).toBe('cli-missing');
    expect(bootState({ providers: [codex, READY_CLI], settings: ONBOARDED })).toBe('ready');
  });
});
