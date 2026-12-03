import { describe, expect, it } from 'vitest';

import type { CommandResult, CommandRunner } from '../process/command-runner.ts';
import { compareVersions, detectClaude, parseAuthStatus, parseCliVersion } from './detect.ts';

function runner(results: Record<string, CommandResult>): CommandRunner {
  return (_program, args) =>
    Promise.resolve(results[args.join(' ')] ?? { exitCode: 1, stdout: '', stderr: 'unknown' });
}

const ok = (stdout: string): CommandResult => ({ exitCode: 0, stdout, stderr: '' });

describe('parsing', () => {
  it('reads the version out of `claude --version`', () => {
    expect(parseCliVersion('2.1.334 (Claude Code)\n')).toBe('2.1.334');
    expect(parseCliVersion('garbage')).toBeNull();
  });

  it('compares versions numerically', () => {
    expect(compareVersions('2.10.0', '2.9.9')).toBeGreaterThan(0);
    expect(compareVersions('2.1.0', '2.1.0')).toBe(0);
  });

  it('keeps only the login state and method from auth status', () => {
    const parsed = parseAuthStatus(
      JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'someone@example.com' }),
    );
    expect(parsed).toEqual({ auth: 'logged-in', authMethod: 'claude.ai' });
    expect(parseAuthStatus('{"loggedIn":false}')).toEqual({ auth: 'logged-out' });
    expect(parseAuthStatus('not json')).toEqual({ auth: 'unknown' });
  });
});

describe('detectClaude', () => {
  it('reports a missing CLI without running anything', async () => {
    const detection = await detectClaude({ runner: runner({}), locate: () => null });
    expect(detection).toMatchObject({ installed: false, auth: 'unknown' });
    expect(detection.problems).toHaveLength(1);
  });

  it('reports an installed, signed in CLI with no problems', async () => {
    const detection = await detectClaude({
      locate: () => '/bin/claude',
      runner: runner({
        '--version': ok('2.1.334 (Claude Code)'),
        'auth status --json': ok('{"loggedIn":true,"authMethod":"claude.ai"}'),
      }),
    });
    expect(detection).toEqual({
      providerId: 'claude',
      displayName: 'Claude',
      installed: true,
      executablePath: '/bin/claude',
      version: '2.1.334',
      auth: 'logged-in',
      authMethod: 'claude.ai',
      problems: [],
    });
  });

  it('flags a signed out CLI and an old version', async () => {
    const detection = await detectClaude({
      locate: () => '/bin/claude',
      runner: runner({
        '--version': ok('1.0.9'),
        'auth status --json': { exitCode: 1, stdout: '{"loggedIn":false}', stderr: '' },
      }),
    });
    expect(detection.auth).toBe('logged-out');
    expect(detection.problems).toHaveLength(2);
  });

  it('degrades to unknown when the CLI cannot answer', async () => {
    const detection = await detectClaude({ locate: () => '/bin/claude', runner: runner({}) });
    expect(detection).toMatchObject({ installed: true, auth: 'unknown' });
    expect(detection.version).toBeUndefined();
  });
});
