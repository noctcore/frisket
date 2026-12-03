/**
 * The sidecar process: newline-delimited JSON requests on stdin, responses and events on stdout,
 * logs on stderr. The desktop shell spawns and supervises it; it holds the provider registry.
 */
import { homedir } from 'node:os';

import { now } from './clock.ts';
import { installShutdown } from './lifecycle.ts';
import { createGitRunner } from './projects/git.ts';
import { pathRulesFor } from './projects/path-safety.ts';
import { createProjectsHost } from './projects/projects-host.ts';
import { createRecentsStore } from './projects/recents.ts';
import { NO_TEMPLATES } from './projects/templates.ts';
import { createDefaultRegistry } from './registry.ts';
import { currentAppConfigDir } from './settings/config-dir.ts';
import { createSettingsStore } from './settings/settings-store.ts';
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

const projects = createProjectsHost({
  settings: () => settings.current(),
  recents: createRecentsStore(configDir),
  // Until the templates package is bundled, create refuses every template id.
  templates: NO_TEMPLATES,
  git: createGitRunner(),
  rules: pathRulesFor(process.platform),
  home: homedir(),
  now,
  log,
});

const sidecar = createSidecar(
  createDefaultRegistry(settings),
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
);

// The shell closes stdin to stop the sidecar; signals cover a shell that died or a terminal.
const stop = installShutdown(sidecar, {
  process: {
    on: (signal, listener) => process.on(signal, listener),
    exit: (code) => process.exit(code),
  },
  log,
});

sidecar.ready();
pumpStdin(process.stdin, sidecar, log)
  .catch((error: unknown) => {
    log(`sidecar: stdin pump failed: ${String(error)}`);
  })
  .finally(() => {
    void stop('stdin closed');
  });
