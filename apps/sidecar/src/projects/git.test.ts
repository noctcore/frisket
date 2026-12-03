import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  createGitRunner,
  type ExecFile,
  execFileWith,
  GitError,
  gitEnvironment,
  type RawExecFile,
  type SpawnOptions,
} from './git.ts';

const errorWith = (fields: object): Error => Object.assign(new Error('spawn failed'), fields);

function recorder(failure: Error | null = null) {
  const calls: { file: string; args: readonly string[]; options: Parameters<ExecFile>[2] }[] = [];
  const execFile: ExecFile = (file, args, options) => {
    calls.push({ file, args, options });
    return failure === null ? Promise.resolve() : Promise.reject(failure);
  };
  return { calls, execFile };
}

describe('createGitRunner', () => {
  it('runs git init in the folder with no shell, a timeout and a filtered environment', async () => {
    const { calls, execFile } = recorder();
    const git = createGitRunner({
      execFile,
      timeoutMs: 1234,
      env: {
        PATH: '/usr/bin',
        HOME: '/home/me',
        ANTHROPIC_API_KEY: 'secret',
        GIT_DIR: '/elsewhere',
      },
    });
    await git.init('/projects/a b; rm -rf ~');
    expect(calls).toEqual([
      {
        file: 'git',
        args: ['init', '--quiet'],
        options: {
          cwd: '/projects/a b; rm -rf ~',
          env: { PATH: '/usr/bin', HOME: '/home/me', GIT_TERMINAL_PROMPT: '0' },
          timeout: 1234,
          windowsHide: true,
        },
      },
    ]);
  });

  it('reports a missing git as git-missing', async () => {
    const git = createGitRunner({ execFile: recorder(errorWith({ code: 'ENOENT' })).execFile });
    await expect(git.init('/p')).rejects.toMatchObject({ code: 'git-missing' });
  });

  it('reports a timeout as git-failed', async () => {
    const failure = errorWith({ killed: true, signal: 'SIGTERM' });
    const git = createGitRunner({ execFile: recorder(failure).execFile, timeoutMs: 50 });
    const error: unknown = await git.init('/p').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GitError);
    expect(error).toMatchObject({
      code: 'git-failed',
      message: 'git init did not finish in 50 ms',
    });
  });

  it('reports any other failure as git-failed without the folder path', async () => {
    const failure = errorWith({ code: 128, message: 'fatal: cannot mkdir /Users/me/secret' });
    const git = createGitRunner({ execFile: recorder(failure).execFile });
    await expect(git.init('/Users/me/secret')).rejects.toMatchObject({
      code: 'git-failed',
      message: 'git init failed',
    });
  });
});

describe('gitEnvironment', () => {
  it('keeps the Windows variables git needs and nothing else', () => {
    expect(
      gitEnvironment({
        Path: 'C:\\Windows',
        SystemRoot: 'C:\\Windows',
        USERPROFILE: 'C:\\Users\\me',
        APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
        GITHUB_TOKEN: 'secret',
        GIT_WORK_TREE: 'C:\\elsewhere',
      }),
    ).toEqual({
      Path: 'C:\\Windows',
      SystemRoot: 'C:\\Windows',
      USERPROFILE: 'C:\\Users\\me',
      APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
      GIT_TERMINAL_PROMPT: '0',
    });
  });
});

const hasGit = ((): boolean => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.runIf(hasGit)('the real git', () => {
  it('initialises a repository in a folder whose name a shell would split', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frisket git $(x) & y '));
    try {
      await createGitRunner().init(dir);
      expect((await stat(join(dir, '.git'))).isDirectory()).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('the spawn options', () => {
  it('always pass shell: false to child_process.execFile', async () => {
    const seen: SpawnOptions[] = [];
    const raw: RawExecFile = (_file, _args, options, callback) => {
      seen.push(options);
      callback(null);
    };
    await createGitRunner({ execFile: execFileWith(raw) }).init('/projects/a');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.shell).toBe(false);
    expect(seen[0]?.cwd).toBe('/projects/a');
  });

  it.runIf(hasGit)('reach the real execFile and initialise a repository', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'frisket git spawn '));
    const seen: SpawnOptions[] = [];
    const spy: RawExecFile = (file, args, options, callback) => {
      seen.push(options);
      return execFile(file, args, options, callback);
    };
    try {
      await createGitRunner({ execFile: execFileWith(spy) }).init(dir);
      expect(seen.map((options) => options.shell)).toEqual([false]);
      expect((await stat(join(dir, '.git'))).isDirectory()).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
