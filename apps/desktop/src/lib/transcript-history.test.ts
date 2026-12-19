import type { SessionEvent, TranscriptLine } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { RECORDINGS } from './fixtures/session-recordings.ts';
import { segmentsFromTranscript } from './transcript-history.ts';

const AT = '2026-12-19T10:00:00.000Z';

const events = (sessionId: string, list: readonly SessionEvent[]): TranscriptLine[] =>
  list.map((event) => ({ kind: 'event', at: AT, event: { ...event, sessionId } }));

describe('segmentsFromTranscript', () => {
  it('folds stored lines into one segment per session with the prompt of each turn', () => {
    const turnOne = RECORDINGS.completed.filter((event) => event.turnId === 1);
    const lines: TranscriptLine[] = [
      { kind: 'prompt', at: AT, sessionId: 's1', turnId: 1, text: 'Make the header calmer' },
      ...events('s1', turnOne),
      { kind: 'notice', at: AT, sessionId: 's2', text: 'A new chat started here.' },
      { kind: 'prompt', at: AT, sessionId: 's2', turnId: 1, text: 'Another idea' },
    ];
    const segments = segmentsFromTranscript(lines);
    expect(segments.map((segment) => segment.sessionId)).toEqual(['s1', 's2']);
    expect(segments[0]?.turns[0]).toMatchObject({
      prompt: 'Make the header calmer',
      status: 'completed',
    });
    expect(segments[0]?.divider).toBeNull();
    expect(segments[1]?.divider).toBe('A new chat started here.');
    // A turn with a prompt and no end (the app quit) shows as cut off, never as running.
    expect(segments[1]?.turns[0]?.status).toBe('cut-off');
  });

  it('replays a stored permission request as one that can no longer be answered', () => {
    const ids = { sessionId: 's1', turnId: 1 };
    const lines: TranscriptLine[] = [
      { kind: 'prompt', at: AT, sessionId: 's1', turnId: 1, text: 'Build it' },
      ...events('s1', [
        { type: 'started', ...ids, providerId: 'claude' },
        {
          type: 'permission-request',
          ...ids,
          requestId: 'perm-1',
          toolName: 'Bash',
          inputSummary: '{"command":"pnpm build"}',
          projectPath: '/work/site',
          timeoutMs: 120_000,
        },
      ]),
    ];
    const block = segmentsFromTranscript(lines)[0]?.turns[0]?.blocks[0];
    // No receive time on replay: not live and no deadline, so no card takes focus.
    expect(block).toMatchObject({ kind: 'permission', live: false, deadline: null });
  });

  it('gives nothing for an empty transcript', () => {
    expect(segmentsFromTranscript([])).toEqual([]);
  });
});
