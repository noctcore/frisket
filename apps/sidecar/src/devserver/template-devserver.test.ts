import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { DevServerStatus, SidecarEvent } from '@frisket/contracts';
import { LANDING_TEMPLATE, writeTemplate } from '@frisket/templates';
import { describe, expect, it } from 'vitest';

import { createDevServers } from './dev-servers.ts';
import { isPortFree } from './free-port.ts';

/**
 * The real template end to end: write a project, install its dependencies with the package
 * manager this machine has (from the network on a cold store), start Vite, get a 200 and stop
 * it with no process left. It needs the network and a few hundred megabytes of package store, so
 * it only runs when FRISKET_DEVSERVER_TEMPLATE=1 is set. The default suite (and the required CI
 * gate) leaves it off and covers the same supervisor with a small fake server; the `template
 * smoke` CI job, which is not a required check, sets it and runs this file.
 */
const enabled = process.env.FRISKET_DEVSERVER_TEMPLATE === '1';

function httpStatus(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path: '/' }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    }).once('error', reject);
  });
}

/**
 * Pids of every process whose working folder is inside `folder`, from `lsof` (macOS and Linux).
 * Empty on Windows, where the check is the free port alone.
 */
function processesUnder(folder: string): string[] {
  if (process.platform === 'win32') return [];
  let out: string;
  try {
    out = execFileSync('lsof', ['-a', '-d', 'cwd', '-F', 'pn'], { encoding: 'utf8' });
  } catch (error) {
    // lsof exits 1 when some processes cannot be read; its output is still complete for ours.
    const stdout = (error as { stdout?: unknown }).stdout;
    out = typeof stdout === 'string' ? stdout : '';
  }
  const pids: string[] = [];
  let pid = '';
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = line.slice(1);
    else if (line.startsWith('n') && line.slice(1).startsWith(folder)) pids.push(pid);
  }
  return pids;
}

describe.runIf(enabled)('the landing template dev server', () => {
  it('installs, answers 200 on loopback and stops with no process left', async () => {
    const root = await mkdtemp(join(tmpdir(), 'frisket-devserver-template-'));
    const events: SidecarEvent[] = [];
    const servers = createDevServers({
      projectRoot: () => Promise.resolve(root),
      emit: (event) => {
        events.push(event);
        if (event.type === 'devserver.log') console.log(`[${event.phase}] ${event.line}`);
        if (event.type === 'devserver.status') console.log(`status: ${event.status.state}`);
      },
    });
    try {
      const written = await writeTemplate({
        template: LANDING_TEMPLATE,
        projectRoot: root,
        projectName: 'Template check',
        projectId: 'template-check',
      });
      expect(written.ok).toBe(true);

      await servers.start('template-check');
      let running: DevServerStatus | undefined;
      const deadline = performance.now() + 240_000;
      while (running === undefined) {
        const status = servers.status('template-check');
        if (status.state === 'running') running = status;
        else if (status.state === 'failed') throw new Error(JSON.stringify(status.failure));
        else if (performance.now() > deadline) throw new Error('the server never came up');
        else await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const port = running.port ?? 0;
      console.log(`running at ${String(running.url)} via ${String(running.packageManager)}`);
      expect(running.url).toBe(`http://127.0.0.1:${String(port)}/`);
      expect(await httpStatus(port)).toBe(200);
      // Vite reports every address it listens on: loopback only, no network address.
      const serverLines = events.flatMap((event) =>
        event.type === 'devserver.log' && event.phase === 'server' ? [event.line] : [],
      );
      expect(serverLines.some((line) => line.includes(`http://127.0.0.1:${String(port)}/`))).toBe(
        true,
      );
      expect(serverLines.some((line) => /Network:\s+http/.test(line))).toBe(false);
      const real = await realpath(root);
      const posix = process.platform !== 'win32';
      expect(processesUnder(real).length > 0 || !posix).toBe(true);

      await servers.stop('template-check');
      expect(await isPortFree(port)).toBe(true);
      expect(processesUnder(real)).toEqual([]);
      console.log('stopped: port free, no process left under the project folder');
    } finally {
      // A failed assertion must not leave the server running.
      await servers.stopAll();
      await rm(root, { recursive: true, force: true });
    }
  }, 300_000);
});
