import { describe, expect, it } from 'vitest';

import { appendTail, describeStderr, redactSecrets, STDERR_TAIL_BYTES } from './redact.ts';

describe('redactSecrets', () => {
  it('blanks keys, bearer tokens and credential-named pairs', () => {
    const out = redactSecrets(
      'key sk-ant-api03-abc_DEF Authorization: Bearer abc.def password=hunter2 api_token: xyz plain=fine',
    );
    expect(out).not.toMatch(/api03|abc\.def|hunter2|xyz/);
    expect(out).toContain('plain=fine');
  });
});

describe('stderr tail', () => {
  it('keeps only the last 2 KB', () => {
    const tail = appendTail('a'.repeat(STDERR_TAIL_BYTES), 'tail');
    expect(tail).toHaveLength(STDERR_TAIL_BYTES);
    expect(tail.endsWith('tail')).toBe(true);
  });

  it('shows the last lines, redacted', () => {
    const shown = describeStderr('one\n\ntwo\nthree\nfour\nfive\nsix token=abc\n');
    expect(shown).toBe('two | three | four | five | six token=[redacted]');
  });
});
