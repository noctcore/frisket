import { describe, expect, it } from 'vitest';

import { createCommandRunner, resolveInvocation } from './command-runner.ts';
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
  it('quotes a .cmd shim path with spaces and cmd metacharacters the way cmd /s expects', () => {
    const shim = 'C:\\Users\\John Doe\\R&D\\npm\\claude.cmd';
    expect(resolveInvocation(shim, ['--version'], 'win32', { SystemRoot: 'C:\\Windows' })).toEqual({
      file: 'C:\\Windows\\System32\\cmd.exe',
      args: ['/d', '/s', '/v:off', '/c', `""${shim}" ^^^"--version^^^""`],
      verbatim: true,
    });
  });

  it('escapes cmd metacharacters inside arguments so they reach the program literally', () => {
    const { args } = resolveInvocation(
      'C:\\npm\\claude.cmd',
      ['a&b', 'x y', 'q"z', '100%'],
      'win32',
      { SystemRoot: 'C:\\Windows' },
    );
    expect(args[4]).toBe(
      '""C:\\npm\\claude.cmd" ^^^"a^^^&b^^^" ^^^"x^^^ y^^^" ^^^"q\\^^^"z^^^" ^^^"100^^^%^^^""',
    );
  });

  it('refuses a .cmd or .bat path with %, which cmd.exe would expand inside its quotes', () => {
    expect(() => resolveInvocation('C:\\Users\\%USERNAME%\\claude.cmd', [], 'win32')).toThrow(
      /cannot run safely/,
    );
    expect(() => resolveInvocation('C:\\100%\\tool.bat', [], 'win32')).toThrow(/cannot run safely/);
  });

  it('refuses an argument with a line break, which would end the cmd.exe line early', () => {
    for (const argument of ['a\nb', 'a\rb', 'a\r\nb']) {
      expect(() => resolveInvocation('C:\\npm\\claude.cmd', [argument], 'win32')).toThrow(
        /line break cannot run safely/,
      );
    }
    expect(resolveInvocation('C:\\x\\claude.exe', ['a\nb'], 'win32').args).toEqual(['a\nb']);
  });

  it('treats .bat like .cmd and leaves .exe alone on Windows', () => {
    expect(resolveInvocation('C:\\x\\tool.BAT', [], 'win32', {}).file).toBe(
      'C:\\Windows\\System32\\cmd.exe',
    );
    expect(resolveInvocation('C:\\x\\tool.BAT', [], 'win32', { SystemRoot: 'D:\\WIN' }).file).toBe(
      'D:\\WIN\\System32\\cmd.exe',
    );
    expect(resolveInvocation('C:\\x\\claude.exe', ['--version'], 'win32')).toEqual({
      file: 'C:\\x\\claude.exe',
      args: ['--version'],
      verbatim: false,
    });
  });

  it('runs a native binary directly', () => {
    expect(resolveInvocation('/usr/local/bin/claude', ['--version'], 'darwin')).toEqual({
      file: '/usr/local/bin/claude',
      args: ['--version'],
      verbatim: false,
    });
  });
});

describe('createCommandRunner', () => {
  it('turns a program that cannot run safely into a failure result instead of throwing', async () => {
    const run = createCommandRunner('win32');
    await expect(run('C:\\100%\\tool.bat', ['--version'])).resolves.toEqual({
      exitCode: null,
      stdout: '',
      stderr: '',
      failure: 'A .cmd or .bat path with % cannot run safely through cmd.exe.',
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
      { overrides: { FRISKET: '1' } },
    );
    expect(child).toEqual({
      PATH: '/bin',
      HOME: '/home/me',
      ANTHROPIC_BASE_URL: 'https://example.invalid',
      CLAUDE_CONFIG_DIR: '/cfg',
      FRISKET: '1',
    });
  });

  it('drops API credentials so the CLI uses its own login, unless explicitly allowed', () => {
    const parent = {
      PATH: '/bin',
      ANTHROPIC_API_KEY: 'key',
      anthropic_auth_token: 'token',
      ANTHROPIC_MODEL: 'kept',
    };
    expect(buildSubprocessEnv(parent)).toEqual({ PATH: '/bin', ANTHROPIC_MODEL: 'kept' });
    expect(buildSubprocessEnv(parent, { allowApiCredentials: true })).toEqual(parent);
  });
});
