import { describe, expect, it } from 'vitest';

import { escapeCmdArgument } from './command-runner.ts';

/** The first implementation, kept as the reference the linear pass must match exactly. */
function referenceEscapeCmdArgument(arg: string): string {
  const meta = /([()\][%!^"`<>&|;, *?])/g;
  const forProgram = `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
  return forProgram.replace(meta, '^$1').replace(meta, '^$1');
}

const ALPHABET = ['\\', '"', 'a', ' ', '^', '%', '&'];

/** Every string up to `maxLength` over the alphabet, in a fixed order. */
function* allStrings(maxLength: number): Generator<string> {
  let layer = [''];
  yield '';
  for (let length = 1; length <= maxLength; length += 1) {
    const next: string[] = [];
    for (const prefix of layer) for (const char of ALPHABET) next.push(prefix + char);
    yield* next;
    layer = next;
  }
}

/** A fixed-seed generator (mulberry32), so a failure reproduces. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('escapeCmdArgument', () => {
  it('quotes and escapes the known shapes', () => {
    // Each cmd metacharacter, the quote included, is caret escaped twice.
    expect(escapeCmdArgument('plain')).toBe('^^^"plain^^^"');
    expect(escapeCmdArgument('a b')).toBe('^^^"a^^^ b^^^"');
    expect(escapeCmdArgument('say "hi"')).toBe('^^^"say^^^ \\^^^"hi\\^^^"^^^"');
    expect(escapeCmdArgument('C:\\dir\\')).toBe('^^^"C:\\dir\\\\^^^"');
    expect(escapeCmdArgument('a\\"b')).toBe('^^^"a\\\\\\^^^"b^^^"');
    expect(escapeCmdArgument('')).toBe('^^^"^^^"');
  });

  it('matches the reference on every string up to length 5 over the alphabet', () => {
    // Compared directly and asserted once: an expect call for each of the 137,257 strings up to
    // length 6 passed the 5 s timeout on a loaded Windows runner. The seeded test below covers
    // longer runs; the first mismatches are kept for the failure message.
    let count = 0;
    const mismatches: string[] = [];
    for (const input of allStrings(5)) {
      const same = escapeCmdArgument(input) === referenceEscapeCmdArgument(input);
      if (!same && mismatches.length < 20) mismatches.push(input);
      count += 1;
    }
    expect(mismatches).toEqual([]);
    expect(count).toBe(19_608);
  });

  it('matches the reference on seeded longer strings', () => {
    const next = seeded(20261219);
    for (let i = 0; i < 3000; i += 1) {
      const length = 7 + Math.floor(next() * 60);
      let input = '';
      for (let j = 0; j < length; j += 1) {
        // Weight backslashes and quotes, the characters whose runs matter.
        const roll = next();
        const index = roll < 0.35 ? 0 : roll < 0.6 ? 1 : Math.floor(next() * ALPHABET.length);
        input += ALPHABET[index] ?? '';
      }
      expect(escapeCmdArgument(input)).toBe(referenceEscapeCmdArgument(input));
    }
  });

  it('escapes a very long backslash run without backtracking', () => {
    const run = 50_000;
    const q = '^^^"';
    expect(escapeCmdArgument(`${'\\'.repeat(run)}a`)).toBe(`${q}${'\\'.repeat(run)}a${q}`);
    expect(escapeCmdArgument('\\'.repeat(run))).toBe(`${q}${'\\'.repeat(run * 2)}${q}`);
    expect(escapeCmdArgument(`${'\\'.repeat(run)}"`)).toBe(`${q}${'\\'.repeat(run * 2)}\\${q}${q}`);
  });
});
