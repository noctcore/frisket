import { describe, expect, it } from 'vitest';

import type { CommandRunner } from '../process/command-runner.ts';
import type { ExecutableCheck, ExecutablePathIssue } from '../process/check-executable.ts';
import {
  ALLOW_API_KEY_ENV,
  apiKeyAllowed,
  CLAUDE_PATH_ENV,
  ClaudeProvider,
} from './claude-provider.ts';

describe('apiKeyAllowed', () => {
  it.each([
    ['unset, setting off', {}, false, false],
    ['unset, setting on', {}, true, true],
    ['empty counts as unset', { [ALLOW_API_KEY_ENV]: '' }, true, true],
    ['the variable at 1 wins over the setting off', { [ALLOW_API_KEY_ENV]: '1' }, false, true],
    ['the variable at 0 wins over the setting on', { [ALLOW_API_KEY_ENV]: '0' }, true, false],
    ['any other value refuses', { [ALLOW_API_KEY_ENV]: 'yes' }, true, false],
  ])('%s', (_label, vars: NodeJS.ProcessEnv, setting, expected) => {
    expect(apiKeyAllowed(vars, setting)).toBe(expected);
  });
});

describe('ClaudeProvider API key opt-in from settings', () => {
  function providerSeeing(vars: NodeJS.ProcessEnv, allowApiKey?: () => boolean) {
    const seen: (NodeJS.ProcessEnv | undefined)[] = [];
    const provider = new ClaudeProvider({
      env: vars,
      locate: () => '/bin/claude',
      runner: (_program, args, options) => {
        seen.push(options?.env);
        return Promise.resolve({
          exitCode: 0,
          stdout: args[0] === '--version' ? '2.1.334' : '{"loggedIn":true}',
          stderr: '',
        });
      },
      ...(allowApiKey === undefined ? {} : { allowApiKey }),
    });
    return { provider, seen };
  }

  const VARS = { PATH: '/bin', ANTHROPIC_API_KEY: 'key' };

  it('keeps the key away when no setting is given', async () => {
    const { provider, seen } = providerSeeing(VARS);
    await provider.detect();
    expect(seen.length).toBeGreaterThan(0);
    for (const passed of seen) expect(passed).not.toHaveProperty('ANTHROPIC_API_KEY');
  });

  it('forwards the key when the setting is on, read again on every launch', async () => {
    let allowed = false;
    const { provider, seen } = providerSeeing(VARS, () => allowed);
    await provider.detect();
    expect(seen.at(-1)).not.toHaveProperty('ANTHROPIC_API_KEY');
    allowed = true;
    await provider.detect();
    expect(seen.at(-1)).toMatchObject({ ANTHROPIC_API_KEY: 'key' });
  });

  it('lets the variable refuse even when the setting is on', async () => {
    const { provider, seen } = providerSeeing({ ...VARS, [ALLOW_API_KEY_ENV]: '0' }, () => true);
    await provider.detect();
    expect(seen.length).toBeGreaterThan(0);
    for (const passed of seen) expect(passed).not.toHaveProperty('ANTHROPIC_API_KEY');
  });
});

describe('ClaudeProvider path override from settings', () => {
  const run: CommandRunner = (_program, args) =>
    Promise.resolve({
      exitCode: 0,
      stdout: args[0] === '--version' ? '2.1.334' : '{"loggedIn":true}',
      stderr: '',
    });

  /** A check that accepts only the paths in `good`, and says why for the rest. */
  function checkWith(good: Record<string, string>, bad: Record<string, ExecutablePathIssue>) {
    return (path: string): ExecutableCheck => {
      const resolved = good[path];
      if (resolved !== undefined) return { ok: true, path: resolved };
      return { ok: false, issue: bad[path] ?? 'not-found' };
    };
  }

  function provider(override: { current: string | null }, env: NodeJS.ProcessEnv = {}) {
    return new ClaudeProvider({
      env,
      runner: run,
      locate: () => '/usr/local/bin/claude',
      claudePath: () => override.current,
      checkExecutable: checkWith(
        { '/opt/claude/bin/claude': '/opt/claude/bin/claude' },
        { '/opt/claude/bin': 'not-a-file', claude: 'not-absolute' },
      ),
    });
  }

  it('searches as before when no override is set', async () => {
    const detection = await provider({ current: null }).detect();
    expect(detection.executablePath).toBe('/usr/local/bin/claude');
    expect(detection).not.toHaveProperty('pathOverrideIssue');
  });

  it('uses a valid override', async () => {
    const detection = await provider({ current: '/opt/claude/bin/claude' }).detect();
    expect(detection.executablePath).toBe('/opt/claude/bin/claude');
    expect(detection).not.toHaveProperty('pathOverrideIssue');
  });

  it('keeps the last working path and reports why when the override turns bad', async () => {
    const override = { current: '/opt/claude/bin/claude' as string | null };
    const claude = provider(override);
    await claude.detect();
    override.current = '/opt/claude/bin';
    const detection = await claude.detect();
    expect(detection.executablePath).toBe('/opt/claude/bin/claude');
    expect(detection.installed).toBe(true);
    expect(detection.pathOverrideIssue).toBe('not-a-file');
  });

  it('falls back to the search when a bad override is the first one seen', async () => {
    const detection = await provider({ current: 'claude' }).detect();
    expect(detection.executablePath).toBe('/usr/local/bin/claude');
    expect(detection.pathOverrideIssue).toBe('not-absolute');
  });

  it('tests a candidate without remembering it', async () => {
    const claude = provider({ current: null });
    const tested = await claude.detect({ candidatePath: '/opt/claude/bin/claude' });
    expect(tested.executablePath).toBe('/opt/claude/bin/claude');
    const after = await claude.detect();
    expect(after.executablePath).toBe('/usr/local/bin/claude');
    const bad = await claude.detect({ candidatePath: '/opt/claude/bin' });
    expect(bad.pathOverrideIssue).toBe('not-a-file');
    expect(bad.executablePath).toBe('/usr/local/bin/claude');
  });

  it('never falls back to a candidate that was only tested, when the saved path turns bad', async () => {
    const override = { current: '/opt/claude/bin/claude' as string | null };
    const claude = new ClaudeProvider({
      env: {},
      runner: run,
      locate: () => '/usr/local/bin/claude',
      claudePath: () => override.current,
      checkExecutable: checkWith(
        {
          '/opt/claude/bin/claude': '/opt/claude/bin/claude',
          '/tmp/try/claude': '/tmp/try/claude',
        },
        { '/opt/claude/bin': 'not-a-file' },
      ),
    });
    await claude.detect();
    const tested = await claude.detect({ candidatePath: '/tmp/try/claude' });
    expect(tested.executablePath).toBe('/tmp/try/claude');
    override.current = '/opt/claude/bin';
    const detection = await claude.detect();
    expect(detection.executablePath).toBe('/opt/claude/bin/claude');
    expect(detection.pathOverrideIssue).toBe('not-a-file');
  });

  it('lets FRISKET_CLAUDE_PATH win over the override and says so', async () => {
    const detection = await provider(
      { current: '/opt/claude/bin/claude' },
      { [CLAUDE_PATH_ENV]: '/env/claude' },
    ).detect();
    expect(detection.executablePath).toBe('/usr/local/bin/claude');
    expect(detection.pathOverrideIssue).toBe('env-override');
  });
});
