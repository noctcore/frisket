import { delimiter } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  createToolchainDetector,
  parseVersion,
  type RawExecFile,
  type ToolSpawnOptions,
} from './detect.ts';

describe('parseVersion', () => {
  it.each([
    ['v22.1.0\n', '22.1.0'],
    ['1.3.5\n', '1.3.5'],
    ['git version 2.45.1.windows.1\n', '2.45.1'],
    ['nothing here', undefined],
  ])('reads %j', (output, expected) => {
    expect(parseVersion(output)).toBe(expected);
  });
});

interface Call {
  readonly file: string;
  readonly args: string[];
  readonly options: ToolSpawnOptions;
}

function fakeExec(answer: (file: string) => string | Error) {
  const calls: Call[] = [];
  const execFile: RawExecFile = (file, args, options, callback) => {
    calls.push({ file, args, options });
    const result = answer(file);
    if (result instanceof Error) callback(result, '');
    else callback(null, result);
  };
  return { execFile, calls };
}

const FOUND = (name: string) => `/opt/tools/${name}`;

describe('the toolchain detector', () => {
  it('reports installed tools with versions and missing ones without', async () => {
    const { execFile } = fakeExec((file) =>
      file.endsWith('node')
        ? 'v22.1.0\n'
        : file.endsWith('git')
          ? 'git version 2.45.1\n'
          : new Error('x'),
    );
    const detect = createToolchainDetector({
      execFile,
      cwd: '/home/me',
      find: (name) => (name === 'bun' ? null : FOUND(name)),
    });
    expect(await detect()).toEqual([
      { toolId: 'node', displayName: 'Node', installed: true, version: '22.1.0' },
      { toolId: 'bun', displayName: 'Bun', installed: false },
      { toolId: 'git', displayName: 'Git', installed: true, version: '2.45.1' },
    ]);
  });

  it('runs the absolute path, with no shell, a filtered environment, a timeout and a neutral folder', async () => {
    const { execFile, calls } = fakeExec(() => '1.0.0');
    const detect = createToolchainDetector({
      execFile,
      cwd: '/home/me',
      find: FOUND,
      environment: { PATH: '/usr/bin', SECRET_TOKEN: 'secret', GIT_DIR: '/elsewhere', HOME: '/h' },
      platform: 'linux',
    });
    await detect();
    expect(calls.map((call) => call.file)).toEqual([
      '/opt/tools/node',
      '/opt/tools/bun',
      '/opt/tools/git',
    ]);
    for (const { args, options } of calls) {
      expect(args).toEqual(['--version']);
      expect(options).toMatchObject({
        shell: false,
        timeout: 5000,
        maxBuffer: 16_384,
        cwd: '/home/me',
        windowsHide: true,
      });
      expect(options.env.SECRET_TOKEN).toBeUndefined();
      expect(options.env.GIT_DIR).toBeUndefined();
      expect(options.env.PATH).toBe('/usr/bin');
    }
  });

  it('never runs a bare name: a tool that cannot be found on PATH is not started', async () => {
    const { execFile, calls } = fakeExec(() => '1.0.0');
    const detect = createToolchainDetector({ execFile, find: () => null });
    expect((await detect()).every((tool) => !tool.installed)).toBe(true);
    expect(calls).toEqual([]);
  });

  it('skips relative PATH entries when it looks a tool up', async () => {
    const { execFile, calls } = fakeExec(() => '1.0.0');
    const detect = createToolchainDetector({
      execFile,
      cwd: '/home/me',
      platform: 'linux',
      environment: { PATH: ['.', 'relative/bin', '/nonexistent-frisket-dir'].join(delimiter) },
    });
    expect((await detect()).every((tool) => !tool.installed)).toBe(true);
    expect(calls).toEqual([]);
  });

  it('runs a Windows .cmd shim only through cmd.exe, verbatim', async () => {
    const { execFile, calls } = fakeExec(() => '1.3.5');
    const detect = createToolchainDetector({
      execFile,
      cwd: 'C:\\Users\\me',
      platform: 'win32',
      find: (name) => (name === 'bun' ? 'C:\\tools\\bun.cmd' : null),
    });
    const tools = await detect();
    expect(tools.find((tool) => tool.toolId === 'bun')).toMatchObject({ installed: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toMatch(/System32[\\/]cmd\.exe$/);
    expect(calls[0]?.args.slice(0, 4)).toEqual(['/d', '/s', '/v:off', '/c']);
    expect(calls[0]?.options.windowsVerbatimArguments).toBe(true);
  });

  it('counts a tool whose check throws as missing, and one without a readable version as installed', async () => {
    const throwing = createToolchainDetector({
      execFile: () => {
        throw new Error('spawn failed');
      },
      find: FOUND,
    });
    expect((await throwing()).every((tool) => !tool.installed)).toBe(true);
    const silent = createToolchainDetector({
      execFile: fakeExec(() => 'ok').execFile,
      find: FOUND,
    });
    expect((await silent())[0]).toEqual({ toolId: 'node', displayName: 'Node', installed: true });
  });

  it('shares one check between requests that overlap, and checks again afterwards', async () => {
    const release: (() => void)[] = [];
    const execFile = vi.fn<RawExecFile>((_file, _args, _options, callback) => {
      release.push(() => {
        callback(null, '1.0.0');
      });
    });
    const detect = createToolchainDetector({ execFile, find: FOUND });
    const first = detect();
    const second = detect();
    expect(execFile).toHaveBeenCalledTimes(3);
    for (const done of release.splice(0)) done();
    expect(await first).toEqual(await second);
    const third = detect();
    expect(execFile).toHaveBeenCalledTimes(6);
    for (const done of release.splice(0)) done();
    await third;
  });

  it('finds git on this machine with a real version, and never throws', async () => {
    const tools = await createToolchainDetector()();
    expect(tools.map((tool) => tool.toolId)).toEqual(['node', 'bun', 'git']);
    const git = tools.find((tool) => tool.toolId === 'git');
    expect(git?.version).toMatch(/^\d+\.\d+/);
    // The repo's own tooling needs git, so this fails only if the lookup itself is broken.
    expect(tools.find((tool) => tool.toolId === 'git')?.installed).toBe(true);
  });
});
