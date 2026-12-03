import { DEFAULT_SETTINGS } from '@frisket/contracts';
import type { CommandRunner } from '@frisket/providers';
import { describe, expect, it } from 'vitest';

import { createDefaultRegistry } from './registry.ts';
import { memorySettings } from './settings/memory-settings.ts';

describe('createDefaultRegistry', () => {
  it('passes the live allowApiKey setting to the Claude provider', async () => {
    const seen: (NodeJS.ProcessEnv | undefined)[] = [];
    const runner: CommandRunner = (_program, args, options) => {
      seen.push(options?.env);
      return Promise.resolve({
        exitCode: 0,
        stdout: args[0] === '--version' ? '2.1.334' : '{"loggedIn":true}',
        stderr: '',
      });
    };
    const settings = memorySettings(DEFAULT_SETTINGS);
    const claude = createDefaultRegistry(settings, {
      runner,
      locate: () => '/bin/claude',
      env: { PATH: '/bin', ANTHROPIC_API_KEY: 'key' },
    }).get('claude');

    await claude.detect();
    expect(seen.at(-1)).not.toHaveProperty('ANTHROPIC_API_KEY');

    await settings.update({ allowApiKey: true });
    await claude.detect();
    expect(seen.at(-1)).toMatchObject({ ANTHROPIC_API_KEY: 'key' });
  });
});
