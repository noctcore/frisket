import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe } from 'vitest';

import { describeProviderConformance } from '../testing/conformance.ts';
import { ClaudeProvider } from './claude-provider.ts';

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
  });
});
