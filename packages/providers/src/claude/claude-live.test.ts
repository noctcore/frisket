import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe } from 'vitest';

import { trackedChildCount } from '../process/child-registry.ts';
import { describeProviderConformance } from '../testing/conformance.ts';
import { ClaudeProvider } from './claude-provider.ts';
import type { QueryFn } from './claude-session.ts';
import { query } from './sdk.ts';

/** The real SDK, but the CLI never sees the turn's abort, so only a forced stop ends it. */
const abortIgnoringQuery: QueryFn = (params) =>
  query({ ...params, options: { ...params.options, abortController: new AbortController() } });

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
      workRunning: () => trackedChildCount() > 0,
    },
    permissions: {
      prompt: 'Use the Bash tool to run exactly this command: echo frisket',
    },
  });
});
