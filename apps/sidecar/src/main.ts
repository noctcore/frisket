/**
 * The sidecar process: newline-delimited JSON requests on stdin, responses and events on stdout,
 * logs on stderr. The desktop shell spawns and supervises it; it holds the provider registry.
 */
import { installShutdown } from './lifecycle.ts';
import { createDefaultRegistry } from './registry.ts';
import { createSidecar } from './sidecar.ts';
import { createLineWriter, pumpStdin } from './stdio.ts';

const log = (message: string): void => {
  process.stderr.write(`${message}\n`);
};

process.on('unhandledRejection', (reason) => {
  log(`sidecar: unhandled rejection: ${String(reason)}`);
});

const sidecar = createSidecar(createDefaultRegistry(), {
  write: createLineWriter(process.stdout, {
    onDrop: (chars) => {
      log(`sidecar: dropped a ${String(chars)} character line, the shell is not reading stdout`);
    },
  }),
  log,
});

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
