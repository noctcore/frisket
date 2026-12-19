import type { TranscriptLine } from '@frisket/contracts';

import {
  INITIAL_SESSIONS_STATE,
  sessionsReducer,
  type SessionsState,
  type Turn,
} from './session-state.ts';

/** The stored turns of one past session, for the chat to show above the live conversation. */
export interface StoredSegment {
  readonly sessionId: string;
  readonly turns: readonly Turn[];
  /** What Frisket wrote into the conversation here, such as where a new chat began. */
  readonly divider: string | null;
}

/**
 * Fold the stored transcript lines of a project, oldest first, into one segment per session.
 * The same reducer that folds live events does the work, so a stored turn looks like a live one.
 * A turn that never ended (the app quit mid-turn) shows as cut off.
 */
export function segmentsFromTranscript(lines: readonly TranscriptLine[]): StoredSegment[] {
  let state: SessionsState = INITIAL_SESSIONS_STATE;
  const dividers = new Map<string, string>();
  const open = (sessionId: string): void => {
    if (state.sessions[sessionId] !== undefined) return;
    state = sessionsReducer(state, {
      type: 'session-opened',
      sessionId,
      startParams: { providerId: 'claude', cwd: '' },
    });
  };
  for (const line of lines) {
    const sessionId = line.kind === 'event' ? line.event.sessionId : line.sessionId;
    open(sessionId);
    if (line.kind === 'event') {
      state = sessionsReducer(state, { type: 'session-event', event: line.event });
    } else if (line.kind === 'prompt') {
      state = sessionsReducer(state, {
        type: 'send-accepted',
        sessionId,
        turnId: line.turnId,
        text: line.text,
        // A stored command keeps its context (with the crop's thumbnail), not the crop itself.
        request:
          line.comments !== undefined
            ? { comments: line.comments, images: [] }
            : line.selection === undefined
              ? null
              : { selection: line.selection, images: [] },
      });
    } else if (!dividers.has(sessionId)) {
      dividers.set(sessionId, line.text);
    }
  }
  for (const sessionId of state.order) {
    state = sessionsReducer(state, { type: 'session-closed', sessionId });
  }
  return state.order.map((sessionId) => ({
    sessionId,
    turns: state.sessions[sessionId]?.turns ?? [],
    divider: dividers.get(sessionId) ?? null,
  }));
}
