import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe } from 'vitest';

import { describeProviderConformance } from '../testing/conformance.ts';
import { ClaudeProvider } from './claude-provider.ts';
import type { QueryFn } from './claude-session.ts';
import { query, type SpawnedProcess } from './sdk.ts';

/** The CLI children the abort-ignoring query started, so only this test's work is checked. */
const stuckChildren: SpawnedProcess[] = [];

/** The real SDK, but the CLI never sees the turn's abort, so only a forced stop ends it. */
const abortIgnoringQuery: QueryFn = (params) => {
  const spawnCli = params.options?.spawnClaudeCodeProcess;
  return query({
    ...params,
    options: {
      ...params.options,
      abortController: new AbortController(),
      ...(spawnCli === undefined
        ? {}
        : {
            spawnClaudeCodeProcess: (spawnOptions) => {
              const child = spawnCli(spawnOptions);
              stuckChildren.push(child);
              return child;
            },
          }),
    },
  });
};

/**
 * The conformance suite against the real `claude` CLI. It spends real usage, so it only runs
 * when FRISKET_LIVE_CLAUDE=1 is set; CI never sets it.
 */
const live = process.env.FRISKET_LIVE_CLAUDE === '1';

describe.runIf(live)('claude against the real CLI', () => {
  describeProviderConformance('claude', {
    createProvider: () => new ClaudeProvider(),
    prompt: 'Reply with the single word: ready',
    longPrompt: 'Write a 600 word essay about the history of letterpress printing.',
    cwd: mkdtempSync(join(tmpdir(), 'frisket-live-')),
    timeoutMs: 120_000,
    abortIgnoring: {
      createProvider: () => new ClaudeProvider({ query: abortIgnoringQuery }),
      // The default dispose bound is 5 s; close should never need more than that.
      closeWithinMs: 6_000,
      workRunning: () =>
        stuckChildren.some((child) => child.exitCode === null && child.signalCode == null),
    },
    permissions: {
      prompt: 'Use the Bash tool to run exactly this command: echo frisket',
    },
  });
});
