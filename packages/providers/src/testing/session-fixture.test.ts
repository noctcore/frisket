import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { type SessionEvent, SessionEventSchema } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { ProviderError } from '../errors.ts';
import type { ProviderSession } from '../provider-session.ts';
import { echoScript, FakeProvider, type FakeProviderOptions } from './fake-provider.ts';

/**
 * The desktop cannot import providers, yet its session store must fold the events a provider
 * really emits. So a few recorded sessions are kept as a fixture the desktop tests replay, and
 * this test fails when the session events and the fixture drift apart. The session id and the
 * turn durations change on every run, so they are replaced with fixed values.
 * Regenerate with `FRISKET_UPDATE_FIXTURES=1 pnpm --filter @frisket/providers test session-fixture`.
 */
const FIXTURE = fileURLToPath(
  new URL('../../../../apps/desktop/src/lib/fixtures/session-recordings.json', import.meta.url),
);

const SESSION_ID = 'recorded-session';

function normalize(event: SessionEvent): SessionEvent {
  const fixed = { ...event, sessionId: SESSION_ID };
  return fixed.type === 'done' ? { ...fixed, durationMs: 0 } : fixed;
}

async function record(
  options: FakeProviderOptions,
  drive: (session: ProviderSession) => Promise<void>,
): Promise<SessionEvent[]> {
  const session = await new FakeProvider(options).startSession({ cwd: process.cwd() });
  const events: SessionEvent[] = [];
  session.onEvent((event) => events.push(event));
  try {
    await drive(session);
  } finally {
    await session.close();
  }
  return events.map((event) => normalize(SessionEventSchema.parse(event)));
}

const RECORDINGS: Record<string, () => Promise<SessionEvent[]>> = {
  /** Two finished turns in one session, with text, a tool call, a file edit and usage. */
  completed: () =>
    record({ script: echoScript }, async (session) => {
      await session.send({ text: 'Make the header calmer' }).finished;
      await session.send({ text: 'Now tighten the spacing' }).finished;
    }),
  /** A turn stopped after its first text chunk. */
  interrupted: () =>
    record({ script: echoScript, stepDelayMs: 5 }, async (session) => {
      let stopped = false;
      session.onEvent((event) => {
        if (event.type !== 'text' || stopped) return;
        stopped = true;
        void session.interrupt();
      });
      await session.send({ text: 'Redesign every screen from scratch' }).finished;
    }),
  /** A turn that writes some text, starts a tool and then fails. */
  errored: () =>
    record(
      {
        script: () => [
          { type: 'text', text: 'Reading the tokens' },
          { type: 'tool-use', toolUseId: 'fake-tool-1', toolName: 'Read', input: { path: 'a' } },
          {
            type: 'fail',
            error: new ProviderError('provider-failure', 'the claude CLI exited with code 1'),
          },
        ],
      },
      async (session) => {
        await session.send({ text: 'Read the tokens' }).finished;
      },
    ),
};

async function recordAll(): Promise<Record<string, SessionEvent[]>> {
  const entries: [string, SessionEvent[]][] = [];
  for (const [name, run] of Object.entries(RECORDINGS)) entries.push([name, await run()]);
  return Object.fromEntries(entries);
}

describe('the desktop session fixture', () => {
  it('matches the events the fake provider emits for each recorded session', async () => {
    const actual = await recordAll();
    if (process.env.FRISKET_UPDATE_FIXTURES === '1') {
      writeFileSync(FIXTURE, `${JSON.stringify(actual, null, 2)}\n`);
    }
    const stored = JSON.parse(readFileSync(FIXTURE, 'utf8')) as unknown;
    expect(stored).toEqual(actual);
  });
});
