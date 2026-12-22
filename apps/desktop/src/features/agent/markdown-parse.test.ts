import { describe, expect, it } from 'vitest';

import { type Block, inlineText, parseInline, parseMarkdown, safeHref } from './markdown-parse.ts';

const kinds = (blocks: readonly Block[]) => blocks.map((block) => block.kind);

describe('safeHref', () => {
  it('keeps absolute https addresses and refuses every other target', () => {
    expect([
      safeHref('https://example.com/a b'),
      safeHref(' HTTPS://Example.com '),
      safeHref('javascript:alert(1)'),
      safeHref('JaVaScRiPt:alert(1)'),
      safeHref('data:text/html,<script>alert(1)</script>'),
      safeHref('http://example.com'),
      safeHref('file:///etc/passwd'),
      safeHref('src/App.tsx'),
      safeHref('//example.com'),
    ]).toEqual([
      'https://example.com/a%20b',
      'https://example.com/',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('parseInline', () => {
  it('reads code spans, emphasis and links, and leaves raw HTML as text', () => {
    const nodes = parseInline('Use `<b>` and **bold** *it* ~~old~~ <script>x</script>');
    expect(nodes.map((node) => node.kind)).toEqual([
      'text',
      'code',
      'text',
      'strong',
      'text',
      'em',
      'text',
      'del',
      'text',
    ]);
    expect(inlineText(nodes)).toBe('Use <b> and bold it old <script>x</script>');
  });

  it('keeps snake_case, lone stars and unclosed markers as they were', () => {
    const text = 'my_var_name and 2 * 3 * 4 and **open and `tick';
    expect(parseInline(text)).toEqual([{ kind: 'text', text }]);
  });

  it('gives a link an address only when it is https', () => {
    const links = parseInline(
      '[a](https://example.com) [b](javascript:alert(1)) [c](src/x.ts) <https://example.org> ![pic](https://example.com/p.png)',
    ).filter((node) => node.kind === 'link');
    expect(links.map((link) => [link.href, inlineText(link.children)])).toEqual([
      ['https://example.com/', 'a'],
      [null, 'b'],
      [null, 'c'],
      ['https://example.org/', 'https://example.org'],
      ['https://example.com/p.png', 'pic'],
    ]);
  });

  it('turns a line feed into a break and honours escapes', () => {
    expect(parseInline('a\\*b\\*\nc')).toEqual([
      { kind: 'text', text: 'a*b*' },
      { kind: 'break' },
      { kind: 'text', text: 'c' },
    ]);
  });
});

describe('parseMarkdown', () => {
  it('reads the blocks a reply uses', () => {
    const blocks = parseMarkdown(
      [
        '# Title',
        '',
        'Para one',
        'still one',
        '',
        '- a',
        '  - nested',
        '- b',
        '',
        '1. first',
        '2. second',
        '',
        '> quoted',
        '',
        '---',
        '',
        '| A | B |',
        '| :-- | --: |',
        '| 1 | 2 |',
        '',
        '```ts',
        'const x = 1;',
        '```',
      ].join('\n'),
    );
    expect(kinds(blocks)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list',
      'quote',
      'rule',
      'table',
      'code',
    ]);
    const [, , bullets, numbers, , , table, code] = blocks;
    expect(bullets?.kind === 'list' && bullets.items.map(kinds)).toEqual([
      ['paragraph', 'list'],
      ['paragraph'],
    ]);
    expect(numbers?.kind === 'list' && [numbers.ordered, numbers.start]).toEqual([true, 1]);
    expect(table?.kind === 'table' && table.align).toEqual(['left', 'right']);
    expect(code).toEqual({ kind: 'code', lang: 'ts', text: 'const x = 1;', closed: true });
  });

  it('shows a fence that has not closed yet (streaming) as code to the end', () => {
    expect(parseMarkdown('Here:\n```sh\npnpm build\npnpm te')).toEqual([
      { kind: 'paragraph', inline: [{ kind: 'text', text: 'Here:' }] },
      { kind: 'code', lang: 'sh', text: 'pnpm build\npnpm te', closed: false },
    ]);
  });

  it('keeps code exactly, HTML and Markdown inside it included', () => {
    const body = '<script>alert(1)</script>\n**not bold**\n  indented';
    const [block] = parseMarkdown(`~~~html\n${body}\n~~~`);
    expect(block).toEqual({ kind: 'code', lang: 'html', text: body, closed: true });
  });

  it('stays quick on hostile input', () => {
    const started = performance.now();
    parseMarkdown(`${'>'.repeat(5000)} deep\n${'['.repeat(20_000)}\n${'*a '.repeat(20_000)}`);
    parseMarkdown('`'.repeat(30_000));
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
