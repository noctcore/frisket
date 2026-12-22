import { describe, expect, it } from 'vitest';

import {
  type Block,
  inlineText,
  cachedSections,
  MAX_CELLS,
  parseInline,
  parseMarkdown,
  parseMarkdownCached,
  safeHref,
  splitSections,
} from './markdown-parse.ts';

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
      safeHref('https://user@example.com'),
      safeHref('https://example.com:pass@evil.example'),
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

  it('caps a table at 32 columns and 2,000 cells, quickly', () => {
    const started = performance.now();
    const wide = parseMarkdown(`${'a|'.repeat(1000)}\n${'-|'.repeat(1000)}\n${'|\n'.repeat(5000)}`);
    const tall = parseMarkdown(`a|b|c\n-|-|-\n${'1|2|3\n'.repeat(5000)}`);
    const cells = (blocks: readonly Block[]) =>
      blocks.reduce(
        (sum, block) =>
          block.kind === 'table' ? sum + block.header.length * (block.rows.length + 1) : sum,
        0,
      );
    expect([
      wide.some((block) => block.kind === 'table'),
      cells(tall) <= MAX_CELLS,
      tall[0]?.kind,
      tall.at(-1)?.kind,
      performance.now() - started < 1500,
    ]).toEqual([false, true, 'table', 'paragraph', true]);
  });

  it('reads hostile input in time that grows linearly', () => {
    // Paragraphs of 10,000 characters, under the plain-text cut, so inline reading runs on all.
    const units = ['[', '[a](', '`a ', '<a:', '*a ', '](', '(('];
    const hostile = (size: number) =>
      Array.from({ length: size / 10_000 }, (_, index) => {
        const unit = units[index % units.length] ?? '[';
        return unit.repeat(Math.floor(10_000 / unit.length));
      }).join('\n\n');
    const time = (size: number) => {
      const started = performance.now();
      parseMarkdown(hostile(size));
      return performance.now() - started;
    };
    // Best of a few runs, with a floor, so a busy machine does not skew the ratio.
    const best = (size: number, runs: number) =>
      Math.min(...Array.from({ length: runs }, () => time(size)));
    const small = Math.max(best(100_000, 3), 20);
    const big = best(1_000_000, 2);
    expect([big < 5000, big < small * 25]).toEqual([true, true]);
    parseMarkdown(`${'>'.repeat(5000)} deep\n${'`'.repeat(30_000)}`);
  });
});

describe('parseMarkdownCached', () => {
  const reply = [
    '# Plan',
    '',
    'First paragraph.',
    '',
    '1. one',
    '',
    '2. two',
    '   still two',
    '',
    '```ts',
    'a',
    '',
    'b',
    '```',
    '',
    '> quote',
    '',
    'Last words',
  ].join('\n');

  it('cuts only where no block runs on, and reads to the same blocks as the whole', () => {
    expect([splitSections(reply).length, parseMarkdownCached(reply)]).toEqual([
      5,
      parseMarkdown(reply),
    ]);
  });

  it('gives back the same block objects for sections already read while a reply grows', () => {
    const first = parseMarkdownCached(`${reply} and`);
    const next = parseMarkdownCached(`${reply} and more`);
    expect([
      first.slice(0, -1).every((block, index) => block === next[index]),
      first.at(-1) === next.at(-1),
    ]).toEqual([true, false]);
  });

  it('reads a cut that falls inside a fence the same as the whole reply', () => {
    const tricky = [
      'a|b\n-|-\n```x|y\n\nP\n```\ncode\n\nmore code\n```',
      '- a\n  ```\n\n```\nreal code\n\nstill code\n```',
    ];
    expect(tricky.map((text) => parseMarkdownCached(text))).toEqual(
      tricky.map((text) => parseMarkdown(text)),
    );
  });

  it('reads a reply with thousands of cuts after a misread fence in linear time', () => {
    const text = `a|b\n-|-\n\`\`\`x|y\n\nP\n\`\`\`\n${'code\n\n'.repeat(5000)}`;
    const started = performance.now();
    const cached = parseMarkdownCached(text);
    const elapsed = performance.now() - started;
    expect([splitSections(text).length >= 5000, cached, elapsed < 1000]).toEqual([
      true,
      parseMarkdown(text),
      true,
    ]);
  });

  it('keeps no copy of the section still streaming, so the cache stays small', () => {
    const before = cachedSections();
    const paragraph = 'word '.repeat(40_000);
    for (let end = 40; end <= paragraph.length; end += 4000)
      parseMarkdownCached(paragraph.slice(0, end));
    expect(cachedSections()).toBe(before);
  });
});
