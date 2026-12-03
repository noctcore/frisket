/**
 * Developer CLI for the provider layer, without the desktop shell.
 *
 *   pnpm --filter @frisket/sidecar prompt "Reply with one word"
 *
 * Runs one real turn through ClaudeProvider against the logged-in `claude` CLI and prints the
 * streamed reply. When the CLI is missing or signed out it says so and exits 0, so scripts and CI
 * never fail on a machine without Claude.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ClaudeProvider } from '@frisket/providers';

async function prompt(text: string): Promise<number> {
  const provider = new ClaudeProvider();
  const detection = await provider.detect();
  if (!detection.installed || detection.auth !== 'logged-in') {
    process.stdout.write(
      `Skipped: Claude is not ready (installed: ${String(detection.installed)}, auth: ${detection.auth}).\n`,
    );
    for (const problem of detection.problems) process.stdout.write(`  - ${problem}\n`);
    return 0;
  }
  const cwd = mkdtempSync(join(tmpdir(), 'frisket-prompt-'));
  const session = await provider.startSession({ cwd });
  session.onEvent((event) => {
    if (event.type === 'text') process.stdout.write(event.text);
    if (event.type === 'tool-use') process.stdout.write(`\n[tool] ${event.toolName}\n`);
    if (event.type === 'usage' && event.costUsd !== undefined) {
      process.stdout.write(
        `\n[usage] ${String(event.inputTokens)} in, ${String(event.outputTokens)} out, $${event.costUsd.toFixed(4)}\n`,
      );
    }
  });
  const terminal = await session.send({ text }).finished;
  await session.close();
  if (terminal.type === 'error') {
    process.stderr.write(`\nTurn failed (${terminal.code}): ${terminal.message}\n`);
    return 1;
  }
  process.stdout.write(`\n[done] ${terminal.reason} in ${String(terminal.durationMs)} ms\n`);
  return 0;
}

const [command, ...rest] = process.argv.slice(2);
if (command !== 'prompt' || rest.length === 0) {
  process.stderr.write('usage: cli.ts prompt "<text>"\n');
  process.exitCode = 2;
} else {
  prompt(rest.join(' ')).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
