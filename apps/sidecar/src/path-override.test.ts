import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_SETTINGS } from '@frisket/contracts';
import type { CommandRunner } from '@frisket/providers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { now } from './clock.ts';
import { createGrantStore } from './grants/grant-store.ts';
import { createHandlers } from './handlers.ts';
import { stubProjects } from './projects/stub-projects.ts';
import { createDefaultRegistry } from './registry.ts';
import { memorySettings } from './settings/memory-settings.ts';
import { createDevServers } from './devserver/dev-servers.ts';

const posixOnly = process.platform === 'win32' ? it.skip : it;

const runner: CommandRunner = (_program, args) =>
  Promise.resolve({
    exitCode: 0,
    stdout: args[0] === '--version' ? '2.1.334' : '{"loggedIn":true}',
    stderr: '',
  });

/**
 * The Claude path override end to end: the saved setting and a tested candidate go through
 * `providers.detect`, validated on the real file system. A bad path never replaces the one that
 * works; it comes back as a typed `pathOverrideIssue`.
 */
describe('the Claude CLI path override', () => {
  let root: string;
  let good: string;
  let other: string;
  let plain: string;
  let folder: string;
  let linkToFolder: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'frisket-path-override-'));
    good = join(root, 'claude');
    other = join(root, 'claude-next');
    for (const path of [good, other]) {
      writeFileSync(path, '#!/bin/sh\n');
      chmodSync(path, 0o755);
    }
    plain = join(root, 'claude.txt');
    writeFileSync(plain, 'not a program');
    chmodSync(plain, 0o644);
    folder = join(root, 'bin');
    mkdirSync(folder);
    linkToFolder = join(root, 'link-to-bin');
    symlinkSync(folder, linkToFolder);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function setup() {
    const settings = memorySettings(DEFAULT_SETTINGS);
    const registry = createDefaultRegistry(settings, {
      runner,
      env: { PATH: '/nowhere' },
      locate: () => '/usr/local/bin/claude',
    });
    const grants = createGrantStore({ now });
    const handlers = createHandlers(
      { registry, sessions: new Map(), onSessionEvent: () => undefined },
      settings,
      stubProjects(),
      grants,
      createDevServers({
        projectRoot: () => Promise.reject(new Error('unused')),
        emit: () => undefined,
      }),
      undefined,
    );
    // A candidate is tested through a grant, as the shell's file dialog would issue it.
    const detect = async (candidatePath?: string) => {
      const { providers } = await handlers['providers.detect']({
        providerId: 'claude',
        ...(candidatePath === undefined
          ? {}
          : { candidateGrantId: grants.issue('claude-cli', candidatePath).grantId }),
      });
      const [claude] = providers;
      if (claude === undefined) throw new Error('no detection');
      return claude;
    };
    return { settings, detect };
  }

  posixOnly('uses a saved path that passes, read live from the settings', async () => {
    const { settings, detect } = setup();
    await settings.update({ claudePath: good });
    expect(await detect()).toMatchObject({ installed: true, executablePath: good });
    await settings.update({ claudePath: other });
    expect((await detect()).executablePath).toBe(other);
  });

  posixOnly.each([
    ['a directory', () => folder, 'not-a-file'],
    ['a missing file', () => join(root, 'nothing'), 'not-found'],
    ['a file without execute permission', () => plain, 'not-executable'],
    ['a symlink to a directory', () => linkToFolder, 'not-a-file'],
  ] as const)(
    'a saved path to %s keeps the old working path and reports why',
    async (_label, path, issue) => {
      const { settings, detect } = setup();
      await settings.update({ claudePath: good });
      await detect();
      await settings.update({ claudePath: path() });
      const detection = await detect();
      expect(detection.executablePath).toBe(good);
      expect(detection.installed).toBe(true);
      expect(detection.pathOverrideIssue).toBe(issue);
    },
  );

  posixOnly('tests a candidate without saving or remembering it', async () => {
    const { settings, detect } = setup();
    expect((await detect(good)).executablePath).toBe(good);
    expect(settings.current().claudePath).toBeNull();
    expect((await detect()).executablePath).toBe('/usr/local/bin/claude');
  });

  it('refuses a relative candidate with a typed issue', async () => {
    const { detect } = setup();
    const detection = await detect('bin/claude');
    expect(detection.pathOverrideIssue).toBe('not-absolute');
    expect(detection.executablePath).toBe('/usr/local/bin/claude');
  });

  it('refuses a candidate without a provider', async () => {
    const settings = memorySettings(DEFAULT_SETTINGS);
    const registry = createDefaultRegistry(settings, { runner, locate: () => null });
    const grants = createGrantStore({ now });
    const handlers = createHandlers(
      { registry, sessions: new Map(), onSessionEvent: () => undefined },
      settings,
      stubProjects(),
      grants,
      createDevServers({
        projectRoot: () => Promise.reject(new Error('unused')),
        emit: () => undefined,
      }),
      undefined,
    );
    const { grantId } = grants.issue('claude-cli', good);
    await expect(handlers['providers.detect']({ candidateGrantId: grantId })).rejects.toMatchObject(
      { code: 'invalid-input' },
    );
  });
});
