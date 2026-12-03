/**
 * The sidecar process: newline-delimited JSON requests on stdin, responses and events on stdout,
 * logs on stderr. The desktop shell spawns and supervises it; it holds the provider registry.
 */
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
  write: createLineWriter(process.stdout),
  log,
});

sidecar.ready();
pumpStdin(process.stdin, sidecar, log).catch((error: unknown) => {
  log(`sidecar: stdin pump failed: ${String(error)}`);
  process.exitCode = 1;
});
