import { describe, expect, it } from 'vitest';

import { asSentence, plainLogLine } from './log-text.ts';

describe('log text', () => {
  it('drops terminal colour codes and links from a log line', () => {
    const line = '\u001b[31m[PARSE_ERROR]\u001b[0m Unexpected token \u001b[38;5;246m|\u001b[0m';
    expect(plainLogLine(line)).toBe('[PARSE_ERROR] Unexpected token |');
    expect(plainLogLine('\u001b]8;;http://x\u0007link\u001b]8;;\u0007')).toBe('link');
    expect(plainLogLine('plain [0m text')).toBe('plain [0m text');
  });

  it('turns a sidecar message into a sentence', () => {
    expect(asSentence('the dev server kept exiting before it answered')).toBe(
      'The dev server kept exiting before it answered.',
    );
    expect(asSentence('Done!')).toBe('Done!');
  });
});
