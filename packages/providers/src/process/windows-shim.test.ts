import { describe, expect, it } from 'vitest';

import { resolveLaunch } from './windows-shim.ts';

const NPM_SCRIPT_SHIM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  ')',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*',
].join('\r\n');

const NPM_NATIVE_SHIM = [
  '@ECHO off',
  'SETLOCAL',
  'CALL :find_dp0',
  '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*',
].join('\r\n');

const SHIM = 'C:\\Users\\John Doe\\AppData\\Roaming\\npm\\claude.cmd';
const reader = (content: string | null) => (path: string) => (path === SHIM ? content : null);

describe('resolveLaunch', () => {
  it('passes a native executable through unchanged', () => {
    expect(
      resolveLaunch('/usr/local/bin/claude', { platform: 'darwin', read: () => null }),
    ).toEqual({ path: '/usr/local/bin/claude', runtime: null });
    expect(resolveLaunch('C:\\x\\claude.exe', { platform: 'win32', read: () => null })).toEqual({
      path: 'C:\\x\\claude.exe',
      runtime: null,
    });
  });

  it('resolves an npm script shim to its cli.js, run with node', () => {
    expect(resolveLaunch(SHIM, { platform: 'win32', read: reader(NPM_SCRIPT_SHIM) })).toEqual({
      path: 'C:\\Users\\John Doe\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js',
      runtime: 'node',
    });
  });

  it('resolves an npm shim that wraps a native binary to that binary', () => {
    expect(resolveLaunch(SHIM, { platform: 'win32', read: reader(NPM_NATIVE_SHIM) })).toEqual({
      path: 'C:\\Users\\John Doe\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
      runtime: null,
    });
  });

  it('returns null for a shim it cannot read or parse', () => {
    expect(resolveLaunch(SHIM, { platform: 'win32', read: reader(null) })).toBeNull();
    expect(
      resolveLaunch(SHIM, { platform: 'win32', read: reader('@echo off\r\nclaude %*') }),
    ).toBeNull();
  });
});
