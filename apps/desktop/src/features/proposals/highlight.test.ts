import { describe, expect, it } from 'vitest';

import { highlightLine, languageOf } from './highlight.ts';

/** The tokens as `kind:text`, plain text left out, for short expectations. */
const marked = (text: string, language: Parameters<typeof highlightLine>[1]): string[] =>
  highlightLine(text, language)
    .filter((token) => token.kind !== 'plain')
    .map((token) => `${token.kind}:${token.text}`);

describe('languageOf', () => {
  it('picks the tokenizer from the extension', () => {
    expect(
      ['src/Hero.tsx', 'a/b.json', 'theme.css', 'index.html', 'README.md', '.env', 'Makefile'].map(
        languageOf,
      ),
    ).toEqual(['script', 'script', 'css', 'markup', 'plain', 'plain', 'plain']);
  });
});

describe('highlightLine', () => {
  it('marks keywords, strings, numbers, comments and JSX tags in script', () => {
    expect(marked('export const size = 48; // px <Button className="h-12">', 'script')).toEqual([
      'keyword:export',
      'keyword:const',
      'number:48',
      'comment:// px <Button className="h-12">',
    ]);
    expect(marked('return <Button className="h-12 w-full">{label}</Button>;', 'script')).toEqual([
      'keyword:return',
      'tag:Button',
      'string:"h-12 w-full"',
      'tag:Button',
    ]);
    expect(marked(' * The hero button.', 'script')).toEqual(['comment: * The hero button.']);
  });

  it('marks at-rules, colours, sizes and comments in CSS', () => {
    expect(marked('@media (min-width: 640px) { color: #a3166e; } /* phones */', 'css')).toEqual([
      'keyword:@media',
      'number:640px',
      'number:#a3166e',
      'comment:/* phones */',
    ]);
  });

  it('marks tags, attribute values and comments in markup', () => {
    expect(marked('<a href="/pricing">Pricing</a> <!-- nav -->', 'markup')).toEqual([
      'tag:a',
      'string:"/pricing"',
      'tag:a',
      'comment:<!-- nav -->',
    ]);
  });

  it('keeps every character, in order, whatever the line holds', () => {
    const lines = ['const a = `x ${y}` + 0x1f;', '"unterminated', '<<>>', 'émoji ✓ 🎉 // done', ''];
    const broken = lines.flatMap((line) =>
      (['script', 'css', 'markup', 'plain'] as const).filter(
        (language) =>
          highlightLine(line, language)
            .map((token) => token.text)
            .join('') !== line,
      ),
    );
    expect(broken).toEqual([]);
  });
});
