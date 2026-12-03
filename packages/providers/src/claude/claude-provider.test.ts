import { describe, expect, it } from 'vitest';

import { ALLOW_API_KEY_ENV, apiKeyAllowed, ClaudeProvider } from './claude-provider.ts';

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
