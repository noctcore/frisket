import { type SessionEvent, SessionEventSchema } from '@frisket/contracts';

import RAW from './session-recordings.json';

export type RecordingName = keyof typeof RAW;

/** The session id every recording uses. */
export const RECORDED_SESSION = 'recorded-session';

/**
 * Sessions as the fake provider really plays them: session-recordings.json, written and checked
 * by the providers package (src/testing/session-fixture.test.ts), parsed through the contract
 * schema so the tests get the real types.
 */
export const RECORDINGS = Object.fromEntries(
  Object.entries(RAW).map(([name, events]) => [
    name,
    events.map((event) => SessionEventSchema.parse(event)),
  ]),
) as Record<RecordingName, SessionEvent[]>;
