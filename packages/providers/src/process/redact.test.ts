import { describe, expect, it } from 'vitest';

import { appendTail, describeStderr, redactSecrets, STDERR_TAIL_BYTES } from './redact.ts';

describe('redactSecrets', () => {
  const hidden: readonly [string, string, string][] = [
    ['an Anthropic key', 'key sk-ant-api03-abc_DEF here', 'api03'],
    ['an oauth token', 'tok sk-ant-oat01-ZZtop9 here', 'oat01'],
    ['a bearer token', 'Authorization: Bearer abc.def', 'abc.def'],
    ['a basic credential', 'Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'],
    ['a token credential', 'Authorization: Token t0k3n', 't0k3n'],
    ['a plain pair', 'password=hunter2 plain=fine', 'hunter2'],
    ['a colon pair', 'api_token: xyz123', 'xyz123'],
    ['a header', 'x-api-key: kk99', 'kk99'],
    ['an env var', 'ANTHROPIC_API_KEY=envkey1', 'envkey1'],
    ['a quoted json key', '{"apiKey": "abc123"}', 'abc123'],
    ['a quoted json token', '{"access_token":"tok123"}', 'tok123'],
    ['a quoted value with spaces', 'password: "my pass phrase"', 'pass phrase'],
    ['an unterminated quote', 'token: "abc', 'abc'],
    ['an escaped quote', '{"api_key": "va\\"lue rest"}', 'rest'],
    ['a comma in a bare value', 'password=abc,def', 'def'],
    ['url userinfo', 'fetch https://user:hunter2@host.example/x failed', 'hunter2'],
    ['a flag with a space', 'bad flag --api-key abc999', 'abc999'],
    ['a flag with equals', 'bad flag --client-secret=abc888', 'abc888'],
  ];

  it.each(hidden)('hides %s', (_name, input, secret) => {
    expect(redactSecrets(input)).not.toContain(secret);
  });

  it('keeps harmless text', () => {
    expect(redactSecrets('unknown option --bogus plain=fine')).toBe(
      'unknown option --bogus plain=fine',
    );
  });

  it('never alters the missing conversation message', () => {
    const phrase = 'No conversation found with session ID: 0a1b2c3d-4e5f-6789-abcd-ef0123456789';
    expect(redactSecrets(phrase)).toBe(phrase);
    expect(describeStderr(`${phrase}\n`)).toBe(phrase);
  });

  it('stays fast on hostile 2 KB input', () => {
    const inputs = [
      'key-'.repeat(512),
      'token-'.repeat(341),
      hidden
        .map(([, input]) => input)
        .join('\n')
        .repeat(8)
        .slice(0, STDERR_TAIL_BYTES),
    ];
    for (const input of inputs) {
      const started = performance.now();
      redactSecrets(input);
      expect(performance.now() - started).toBeLessThan(100);
    }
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

  it('drops the first line of a truncated tail, whose secret prefix may be cut off', () => {
    const tail = `${'A'.repeat(3000)}LEAKYSECRET${'B'.repeat(50)}\nsecond line\n`.slice(
      -STDERR_TAIL_BYTES,
    );
    expect(tail).toHaveLength(STDERR_TAIL_BYTES);
    expect(tail).toContain('LEAKYSECRET');
    expect(describeStderr(tail)).toBe('second line');
  });
});
