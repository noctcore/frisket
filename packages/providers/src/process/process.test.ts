import { describe, expect, it } from 'vitest';

import { resolveInvocation } from './command-runner.ts';
import { findExecutable } from './find-executable.ts';
import { buildSubprocessEnv } from './subprocess-env.ts';

describe('findExecutable', () => {
  it('walks PATH with PATHEXT on Windows and finds an npm .cmd shim', () => {
    const files = new Set(['C:\\tools\\claude.cmd']);
    const found = findExecutable('claude', {
      platform: 'win32',
      env: { Path: 'C:\\empty;C:\\tools', PATHEXT: '.EXE;.CMD' },
      isFile: (path) => files.has(path.replaceAll('/', '\\')),
    });
    expect(found?.replaceAll('/', '\\')).toBe('C:\\tools\\claude.cmd');
  });

  it('falls back to known locations when PATH has nothing', () => {
    const found = findExecutable('claude', {
      platform: 'darwin',
      env: { PATH: '/usr/bin' },
      fallbacks: ['/missing/claude', '/home/me/.local/bin/claude'],
      isFile: (path) => path === '/home/me/.local/bin/claude',
    });
    expect(found).toBe('/home/me/.local/bin/claude');
  });

  it('returns null when nothing matches', () => {
    expect(findExecutable('claude', { env: { PATH: '' }, isFile: () => false })).toBeNull();
  });
});

describe('resolveInvocation', () => {
  it('routes a Windows .cmd shim through cmd.exe with fixed arguments', () => {
    expect(resolveInvocation('C:\\npm\\claude.cmd', ['--version'], 'win32')).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', '"C:\\npm\\claude.cmd"', '--version'],
    });
  });

  it('runs a native binary directly', () => {
    expect(resolveInvocation('/usr/local/bin/claude', ['--version'], 'darwin')).toEqual({
      file: '/usr/local/bin/claude',
      args: ['--version'],
    });
  });
});

describe('buildSubprocessEnv', () => {
  it('keeps essentials and agent config, drops unrelated variables', () => {
    const child = buildSubprocessEnv(
      {
        PATH: '/bin',
        HOME: '/home/me',
        ANTHROPIC_BASE_URL: 'https://example.invalid',
        CLAUDE_CONFIG_DIR: '/cfg',
        CLOUD_KEY: 'dropped',
        SOME_TOKEN: 'dropped',
      },
      { FRISKET: '1' },
    );
    expect(child).toEqual({
      PATH: '/bin',
      HOME: '/home/me',
      ANTHROPIC_BASE_URL: 'https://example.invalid',
      CLAUDE_CONFIG_DIR: '/cfg',
      FRISKET: '1',
    });
  });
});
