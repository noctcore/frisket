/**
 * The sidecar process: newline-delimited JSON requests on stdin, responses and events on stdout,
 * logs on stderr. The desktop shell spawns and supervises it; it holds the provider registry.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

import { findTemplate, writeTemplate } from '@frisket/templates';

import { now } from './clock.ts';
import { installShutdown } from './lifecycle.ts';
import { createGitRunner } from './projects/git.ts';
import { pathRulesFor } from './projects/path-safety.ts';
import { createProjectsHost } from './projects/projects-host.ts';
import { createRecentsStore } from './projects/recents.ts';
import {
  createTemplateWriter,
  describeTemplateSource,
  templateSourceFrom,
} from './projects/template-source.ts';
import { createTranscriptStore } from './transcripts/transcript-store.ts';
import { createDefaultRegistry } from './registry.ts';
import { currentAppConfigDir } from './settings/config-dir.ts';
import { createSettingsStore } from './settings/settings-store.ts';
import { createGrantStore } from './grants/grant-store.ts';
import { createSidecar } from './sidecar.ts';
import { createLineWriter, pumpStdin } from './stdio.ts';

const log = (message: string): void => {
  process.stderr.write(`${message}\n`);
};

process.on('unhandledRejection', (reason) => {
  log(`sidecar: unhandled rejection: ${String(reason)}`);
});

// Settings load before readiness, so the first request already sees them. A bad file never
// stops startup: the store falls back to the defaults and keeps a backup.
const configDir = currentAppConfigDir();
const settings = createSettingsStore(configDir, log);
await settings.load();

// A packaged app reads templates from its bundled resources; the shell passes that folder.
const templateSource = templateSourceFrom(process.env);
log(await describeTemplateSource(templateSource));

const transcripts = createTranscriptStore({ log });

const projects = createProjectsHost({
  removeTranscripts: (root) => transcripts.remove(root),
  settings: () => settings.current(),
  recents: createRecentsStore(configDir),
  templates: createTemplateWriter({ find: findTemplate, write: writeTemplate }, templateSource),
  git: createGitRunner(),
  rules: pathRulesFor(process.platform),
  home: homedir(),
  now,
  log,
});

const sidecar = createSidecar(
  createDefaultRegistry(settings, { userSkillsCacheDir: join(configDir, 'user-skills'), log }),
  {
    write: createLineWriter(process.stdout, {
      onDrop: (chars) => {
        log(`sidecar: dropped a ${String(chars)} character line, the shell is not reading stdout`);
      },
    }),
    log,
  },
  settings,
  projects,
  createGrantStore({ now }),
  undefined,
  transcripts,
);

// The shell closes stdin to stop the sidecar; signals cover a shell that died or a terminal.
const stop = installShutdown(sidecar, {
  process: {
    on: (signal, listener) => process.on(signal, listener),
    exit: (code) => process.exit(code),
  },
  log,
});

// A bug that throws outside a request must not leave dev servers or agent processes running:
// log it and take the normal shutdown path, which stops them.
process.on('uncaughtException', (error) => {
  log(`sidecar: uncaught exception: ${error.stack ?? error.message}`);
  void stop('uncaught exception');
});

sidecar.ready();
pumpStdin(process.stdin, sidecar, log)
  .catch((error: unknown) => {
    log(`sidecar: stdin pump failed: ${String(error)}`);
  })
  .finally(() => {
    void stop('stdin closed');
  });
