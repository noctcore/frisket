import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

import { isProcessAlive, waitForExit } from '@frisket/providers/testing';
import { describe, expect, it } from 'vitest';

import { LineBuffer } from '../line-buffer.ts';
import { killTree, spawnTree, taskkillPath } from './process-tree.ts';

const FAKE_SERVER = fileURLToPath(
  new URL('../fixtures/devserver/fake-server.mjs', import.meta.url),
);

/** Reads `pid <n>` lines from the tree's stdout until `count` pids have arrived. */
function pids(child: ChildProcess, count: number): Promise<number[]> {
  const found: number[] = [];
  const buffer = new LineBuffer();
  return new Promise((resolve) => {
    child.stdout?.on('data', (chunk: Buffer) => {
      for (const line of buffer.push(chunk).lines) {
        const match = /pid (\d+)$/.exec(line);
        if (match?.[1] !== undefined) found.push(Number(match[1]));
        if (found.length === count) resolve(found);
      }
    });
  });
}

describe.runIf(process.platform !== 'win32')('the lifeline', () => {
  it('ends the whole tree when the sidecar side of its pipe closes', async () => {
    const child = spawnTree({
      program: process.execPath,
      args: [FAKE_SERVER, '--host', '127.0.0.1', '--port', '0'],
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '', FAKE_MODE: 'tree' },
      lifeline: process.execPath,
    });
    const tree = [child.pid ?? 0, ...(await pids(child, 2))];
    expect(tree.every(isProcessAlive)).toBe(true);
    // What a crashed or killed sidecar does to the pipe.
    child.stdin?.destroy();
    try {
      // The lifeline sends SIGTERM at once; the grace period is only for processes that ignore it.
      const gone = await Promise.all(tree.map((pid) => waitForExit(pid, 4_000)));
      expect(gone).toEqual(tree.map(() => true));
    } finally {
      // Never leave the tree behind when the check fails.
      try {
        process.kill(-(child.pid ?? 0), 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
  }, 10_000);

  it('leaves with the exit code of the command it runs', async () => {
    const child = spawnTree({
      program: process.execPath,
      args: ['-e', 'process.exit(7)'],
      cwd: process.cwd(),
      env: { PATH: process.env.PATH ?? '' },
      lifeline: process.execPath,
    });
    const code = await new Promise((resolve) => child.once('exit', resolve));
    expect(code).toBe(7);
  });
});

describe('tree kill on Windows', () => {
  function fakeChild(exitCode: number | null): ChildProcess {
    return Object.assign(new EventEmitter(), {
      pid: 4242,
      exitCode,
      signalCode: null,
    }) as unknown as ChildProcess;
  }

  it('never runs taskkill on a root that already exited, whose pid may be reused', async () => {
    const runs: string[][] = [];
    await killTree(fakeChild(1), {
      platform: 'win32',
      taskkill: (program, args) => {
        runs.push([program, ...args]);
        return Promise.resolve();
      },
    });
    expect(runs).toEqual([]);
  });

  it('runs taskkill by its full path on a running root', async () => {
    const runs: string[][] = [];
    const child = fakeChild(null);
    await killTree(child, {
      platform: 'win32',
      taskkill: (program, args) => {
        runs.push([program, ...args]);
        Object.assign(child, { exitCode: 1 });
        child.emit('exit', 1, null);
        return Promise.resolve();
      },
    });
    expect(runs).toEqual([[taskkillPath(), '/T', '/F', '/PID', '4242']]);
    expect(taskkillPath({ SystemRoot: 'C:\\Windows' })).toMatch(/System32.taskkill\.exe$/);
  });
});
