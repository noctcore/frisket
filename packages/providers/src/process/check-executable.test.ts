import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkExecutable } from './check-executable.ts';

const posixOnly = process.platform === 'win32' ? it.skip : it;

describe('checkExecutable on the real file system', () => {
  let root: string;
  let tool: string;
  let plain: string;
  let folder: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'frisket-check-exec-'));
    tool = join(root, 'claude');
    writeFileSync(tool, '#!/bin/sh\necho 2.1.4\n');
    chmodSync(tool, 0o755);
    plain = join(root, 'notes.txt');
    writeFileSync(plain, 'not a program');
    chmodSync(plain, 0o644);
    folder = join(root, 'bin');
    mkdirSync(folder);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  posixOnly('accepts an executable file', () => {
    expect(checkExecutable(tool)).toEqual({ ok: true, path: tool });
  });

  it('refuses a relative path before touching the disk', () => {
    expect(checkExecutable('bin/claude')).toEqual({ ok: false, issue: 'not-absolute' });
    expect(checkExecutable('./claude')).toEqual({ ok: false, issue: 'not-absolute' });
  });

  it('refuses a missing path', () => {
    expect(checkExecutable(join(root, 'nothing-here'))).toEqual({ ok: false, issue: 'not-found' });
  });

  it('refuses a directory', () => {
    expect(checkExecutable(folder)).toEqual({ ok: false, issue: 'not-a-file' });
  });

  posixOnly('refuses a file without execute permission', () => {
    expect(checkExecutable(plain)).toEqual({ ok: false, issue: 'not-executable' });
  });

  posixOnly('follows a symlink: to a directory fails, to an executable passes', () => {
    const toFolder = join(root, 'link-to-folder');
    const toTool = join(root, 'link-to-tool');
    symlinkSync(folder, toFolder);
    symlinkSync(tool, toTool);
    expect(checkExecutable(toFolder)).toEqual({ ok: false, issue: 'not-a-file' });
    expect(checkExecutable(toTool)).toEqual({ ok: true, path: toTool });
  });
});

const windowsOnly = process.platform === 'win32' ? it : it.skip;

describe('checkExecutable on a real Windows file system', () => {
  windowsOnly('accepts a claude.cmd in a local temp folder, with the native realpath', () => {
    const dir = mkdtempSync(join(tmpdir(), 'frisket-check-exec-win-'));
    try {
      const shim = join(dir, 'claude.cmd');
      writeFileSync(shim, '@echo 2.1.4\r\n');
      expect(checkExecutable(shim)).toEqual({ ok: true, path: shim });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('checkExecutable on Windows', () => {
  const files = new Set(['C:\\Tools\\claude.cmd', 'C:\\Tools\\claude.exe']);
  const options = {
    platform: 'win32' as const,
    env: { PATHEXT: '.EXE;.CMD' },
    realpath: (path: string) => path,
    stat: (path: string) =>
      files.has(path)
        ? { isFile: () => true }
        : path === 'C:\\Tools'
          ? { isFile: () => false }
          : null,
  };

  it('resolves a bare name through PATHEXT, in PATHEXT order', () => {
    expect(checkExecutable('C:\\Tools\\claude', options)).toEqual({
      ok: true,
      path: 'C:\\Tools\\claude.exe',
    });
  });

  it('takes a path with an extension as it is', () => {
    expect(checkExecutable('C:\\Tools\\claude.cmd', options)).toEqual({
      ok: true,
      path: 'C:\\Tools\\claude.cmd',
    });
  });

  it('refuses a relative, a missing and a directory path', () => {
    expect(checkExecutable('Tools\\claude', options)).toEqual({ ok: false, issue: 'not-absolute' });
    expect(checkExecutable('D:\\claude', options)).toEqual({ ok: false, issue: 'not-found' });
    expect(checkExecutable('C:\\Tools', options)).toEqual({ ok: false, issue: 'not-a-file' });
  });

  it.each([
    '\\\\nas\\share\\claude.exe',
    '//nas/share/claude.exe',
    '\\/host/share/claude.exe',
    '/\\host/share/claude.exe',
    '\\\\?\\UNC\\nas\\share\\claude.exe',
    '\\\\?\\C:\\Tools\\claude.exe',
    '\\\\.\\pipe\\claude',
    '\\??\\C:\\Tools\\claude.exe',
  ])('refuses the network or device path %s before touching it', (path) => {
    const touched: string[] = [];
    const watching = {
      ...options,
      stat: (candidate: string) => {
        touched.push(candidate);
        return options.stat(candidate);
      },
      realpath: (candidate: string) => {
        touched.push(candidate);
        return candidate;
      },
    };
    expect(checkExecutable(path, watching)).toEqual({ ok: false, issue: 'network-path' });
    expect(touched).toEqual([]);
  });

  it('refuses a drive-letter path whose real path cannot be resolved, failing closed', () => {
    const unresolved = { ...options, realpath: () => null };
    expect(checkExecutable('C:\\Tools\\claude.exe', unresolved)).toEqual({
      ok: false,
      issue: 'network-path',
    });
  });

  it('refuses a mapped network drive, which resolves to a UNC path', () => {
    const mapped = {
      ...options,
      stat: () => ({ isFile: () => true }),
      realpath: () => '\\\\nas\\share\\claude.exe',
    };
    expect(checkExecutable('Z:\\claude.exe', mapped)).toEqual({
      ok: false,
      issue: 'network-path',
    });
  });

  it('refuses a % in the path, which cmd.exe would expand, as not runnable', () => {
    const anything = { ...options, stat: () => ({ isFile: () => true }) };
    expect(checkExecutable('C:\\Tools\\%USERNAME%\\claude.cmd', anything)).toEqual({
      ok: false,
      issue: 'not-executable',
    });
  });

  it('refuses a file Windows cannot start: another extension, or none with no runnable twin', () => {
    const notes = { ...options, stat: () => ({ isFile: () => true }) };
    expect(checkExecutable('C:\\Tools\\claude.txt', notes)).toEqual({
      ok: false,
      issue: 'not-executable',
    });
    const scriptOnly = {
      ...options,
      stat: (path: string) => (path === 'C:\\npm\\claude' ? { isFile: () => true } : null),
    };
    expect(checkExecutable('C:\\npm\\claude', scriptOnly)).toEqual({
      ok: false,
      issue: 'not-executable',
    });
  });
});
