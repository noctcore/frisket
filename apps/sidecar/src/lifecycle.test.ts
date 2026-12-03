import { describe, expect, it } from 'vitest';

import { installShutdown, type ProcessHooks } from './lifecycle.ts';

function fakeProcess() {
  const handlers = new Map<string, () => void>();
  const exits: number[] = [];
  const hooks: ProcessHooks = {
    on: (signal, listener) => {
      handlers.set(signal, listener);
    },
    exit: (code) => {
      exits.push(code);
    },
  };
  return { hooks, handlers, exits };
}

describe('installShutdown', () => {
  it('closes the sessions and exits when a signal arrives', async () => {
    const proc = fakeProcess();
    let closed = 0;
    const stop = installShutdown(
      {
        shutdown: () => {
          closed += 1;
          return Promise.resolve();
        },
      },
      { process: proc.hooks, log: () => undefined },
    );
    expect([...proc.handlers.keys()].sort()).toEqual(['SIGHUP', 'SIGINT', 'SIGTERM']);
    proc.handlers.get('SIGTERM')?.();
    await stop('again');
    expect(closed).toBe(1);
    expect(proc.exits).toEqual([0]);
  });

  it('exits after the deadline when closing the sessions hangs', async () => {
    const proc = fakeProcess();
    const logs: string[] = [];
    const stop = installShutdown(
      { shutdown: () => new Promise<void>(() => undefined) },
      { process: proc.hooks, log: (line) => logs.push(line), deadlineMs: 20 },
    );
    await stop('stdin closed');
    expect(proc.exits).toEqual([0]);
    expect(logs.some((line) => line.includes('deadline'))).toBe(true);
  });

  it('still exits when closing the sessions throws', async () => {
    const proc = fakeProcess();
    const stop = installShutdown(
      { shutdown: () => Promise.reject(new Error('boom')) },
      { process: proc.hooks, log: () => undefined },
    );
    await stop('stdin closed');
    expect(proc.exits).toEqual([0]);
  });
});
