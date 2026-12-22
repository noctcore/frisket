/**
 * A small Markdown reader for the agent's replies. It turns text into a tree of plain data that
 * the renderer draws as React elements, so nothing in a reply ever becomes markup: raw HTML stays
 * text, and a link carries an address only when it is an absolute https URL. It reads the parts
 * replies use (paragraphs, headings, fenced code, lists, quotes, rules, tables, emphasis, code
 * spans and links) and leaves everything else as the text it was.
 */

export type Inline =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'break' }
  | { readonly kind: 'strong' | 'em' | 'del'; readonly children: readonly Inline[] }
  | {
      readonly kind: 'link';
      /** The normalised https address, or null when the target is anything else. */
      readonly href: string | null;
      /** The target as written, shown when it cannot be opened. */
      readonly target: string;
      readonly children: readonly Inline[];
    };

export type Align = 'left' | 'center' | 'right' | null;

export type Block =
  | { readonly kind: 'paragraph'; readonly inline: readonly Inline[] }
  | { readonly kind: 'heading'; readonly level: number; readonly inline: readonly Inline[] }
  | {
      readonly kind: 'code';
      readonly lang: string;
      readonly text: string;
      /** False while a streamed fence has not closed yet. */
      readonly closed: boolean;
    }
  | {
      readonly kind: 'list';
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly (readonly Block[])[];
    }
  | { readonly kind: 'quote'; readonly blocks: readonly Block[] }
  | { readonly kind: 'rule' }
  | {
      readonly kind: 'table';
      readonly align: readonly Align[];
      readonly header: readonly (readonly Inline[])[];
      readonly rows: readonly (readonly (readonly Inline[])[])[];
    };

/** Nesting deeper than this (quotes in lists in quotes...) reads as plain paragraphs. */
const MAX_DEPTH = 6;
/** A paragraph longer than this is shown as plain text, so inline reading stays cheap. */
const MAX_INLINE = 20_000;

/**
 * An absolute https URL, normalised, or null for every other scheme, for relative paths and for
 * an address that carries a user name or password (it can disguise where it really goes).
 */
export function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.username !== '' || url.password !== '') return null;
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Inline

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;

function isWord(char: string | undefined): boolean {
  return char !== undefined && WORD.test(char);
}

function isSpace(char: string | undefined): boolean {
  return char === undefined || /\s/.test(char);
}

/** Merges neighbouring text nodes, so a sentence stays one text node where it can. */
function pushText(out: Inline[], text: string): void {
  if (text.length === 0) return;
  const last = out.at(-1);
  if (last?.kind === 'text') out[out.length - 1] = { kind: 'text', text: last.text + text };
  else out.push({ kind: 'text', text });
}

/**
 * For each `[` and `(`, the index of the bracket that closes it, or -1, found in one pass so
 * that no bracket is ever scanned twice. Escaped brackets do not count, and a `(` never closes
 * on a later line (a link's target sits on one line).
 */
function bracketPairs(text: string): Int32Array {
  const pairs = new Int32Array(text.length).fill(-1);
  const squares: number[] = [];
  let rounds: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\') index += 1;
    else if (char === '[') squares.push(index);
    else if (char === '(') rounds.push(index);
    else if (char === '\n') rounds = [];
    else if (char === ']') {
      const open = squares.pop();
      if (open !== undefined) pairs[open] = index;
    } else if (char === ')') {
      const open = rounds.pop();
      if (open !== undefined) pairs[open] = index;
    }
  }
  return pairs;
}

/** The target inside `(target "title")`: the title is dropped, `<...>` unwrapped. */
function targetOf(inner: string): string {
  const target = inner.trim().replace(/\s+("[^"]*"|'[^']*')$/, '');
  return target.startsWith('<') && target.endsWith('>') ? target.slice(1, -1) : target;
}

/** The longest autolink (`<https://...>`) read; a longer one stays text. */
const MAX_AUTOLINK = 2048;

class InlineReader {
  private readonly missing = new Set<string>();
  private pairs: Int32Array | null = null;
  private readonly text: string;
  private readonly depth: number;
  constructor(text: string, depth: number) {
    this.text = text;
    this.depth = depth;
  }

  /** Where the closing run of `marker` is, or -1; remembers runs that never close. */
  private closer(marker: string, from: number): number {
    if (this.missing.has(marker)) return -1;
    let index = this.text.indexOf(marker, from);
    while (index !== -1) {
      const before = this.text[index - 1];
      const after = this.text[index + marker.length];
      const flanks = !isSpace(before);
      const wordSafe = !marker.startsWith('_') || !isWord(after);
      // A run longer than the marker (`***`) is not this marker's end unless it ends there.
      const exact = after === undefined || !marker.startsWith(after) || marker.length >= 2;
      if (flanks && wordSafe && exact && index > from) return index;
      index = this.text.indexOf(marker, index + 1);
    }
    this.missing.add(marker);
    return -1;
  }

  private nested(slice: string): readonly Inline[] {
    return this.depth >= MAX_DEPTH
      ? [{ kind: 'text', text: slice }]
      : parseInline(slice, this.depth + 1);
  }

  read(): readonly Inline[] {
    const { text } = this;
    const out: Inline[] = [];
    let plain = '';
    let index = 0;
    const flush = () => {
      pushText(out, plain);
      plain = '';
    };
    while (index < text.length) {
      const char = text.charAt(index);
      const next = text[index + 1];
      if (char === '\\' && next !== undefined && PUNCTUATION.test(next)) {
        plain += next;
        index += 2;
        continue;
      }
      if (char === '\n') {
        flush();
        out.push({ kind: 'break' });
        index += 1;
        continue;
      }
      if (char === '`') {
        let width = 1;
        while (text[index + width] === '`') width += 1;
        const run = '`'.repeat(width);
        const end = this.codeEnd(run, index + run.length);
        if (end === -1) {
          plain += run;
          index += run.length;
          continue;
        }
        let code = text.slice(index + run.length, end).replaceAll('\n', ' ');
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ')) code = code.slice(1, -1);
        flush();
        out.push({ kind: 'code', text: code });
        index = end + run.length;
        continue;
      }
      const link = this.link(index);
      if (link !== null) {
        flush();
        out.push(link.node);
        index = link.end;
        continue;
      }
      const span = this.emphasis(index);
      if (span !== null) {
        flush();
        out.push(span.node);
        index = span.end;
        continue;
      }
      plain += char;
      index += 1;
    }
    flush();
    return out;
  }

  /** The start of the backtick run of exactly the opening length, or -1. */
  private codeEnd(run: string, from: number): number {
    const key = `code${String(run.length)}`;
    if (this.missing.has(key)) return -1;
    let index = this.text.indexOf(run, from);
    while (index !== -1) {
      const longer = this.text[index + run.length] === '`' || this.text[index - 1] === '`';
      if (!longer) return index;
      index = this.text.indexOf(run, index + run.length);
      while (index !== -1 && this.text[index - 1] === '`') index += 1;
    }
    this.missing.add(key);
    return -1;
  }

  /** The closing bracket for the one at `open`, from the one-pass table. */
  private pairOf(open: number): number {
    this.pairs ??= bracketPairs(this.text);
    return this.pairs[open] ?? -1;
  }

  private autolink(index: number): { node: Inline; end: number } | null {
    const { text } = this;
    // A target holds no space, `<` or `>`, so a scan stops at the next `<`: reading stays linear.
    let end = index + 1;
    const stop = Math.min(text.length, index + MAX_AUTOLINK);
    while (end < stop && !/[\s<>]/.test(text.charAt(end))) end += 1;
    if (text[end] !== '>') return null;
    const target = text.slice(index + 1, end);
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]{1,31}:/.test(target)) return null;
    return {
      node: {
        kind: 'link',
        href: safeHref(target),
        target,
        children: [{ kind: 'text', text: target }],
      },
      end: end + 1,
    };
  }

  private link(index: number): { node: Inline; end: number } | null {
    const { text } = this;
    if (text[index] === '<') return this.autolink(index);
    const image = text[index] === '!' && text[index + 1] === '[';
    const open = image ? index + 1 : index;
    if (text[open] !== '[') return null;
    const close = this.pairOf(open);
    if (close === -1 || text[close + 1] !== '(') return null;
    const shut = this.pairOf(close + 1);
    if (shut === -1) return null;
    const target = targetOf(text.slice(close + 2, shut));
    const label = text.slice(open + 1, close);
    // Pictures are never loaded from a reply; one shows as a link to where it lives.
    const children = this.nested(label.length === 0 ? target : label);
    return {
      node: { kind: 'link', href: safeHref(target), target, children },
      end: shut + 1,
    };
  }

  private emphasis(index: number): { node: Inline; end: number } | null {
    const { text } = this;
    const char = text[index];
    if (char !== '*' && char !== '_' && char !== '~') return null;
    const double = text[index + 1] === char;
    if (char === '~' && !double) return null;
    const marker = double ? char + char : char;
    const after = text[index + marker.length];
    // An opener must touch the text it wraps, and `_` inside a word (snake_case) stays a letter.
    if (isSpace(after)) return null;
    if (char === '_' && isWord(text[index - 1])) return null;
    const end = this.closer(marker, index + marker.length);
    if (end === -1) return null;
    const kind = char === '~' ? 'del' : double ? 'strong' : 'em';
    return {
      node: { kind, children: this.nested(text.slice(index + marker.length, end)) },
      end: end + marker.length,
    };
  }
}

/** Inline text to nodes: code spans, emphasis, links and line breaks; the rest stays text. */
export function parseInline(text: string, depth = 0): readonly Inline[] {
  if (text.length > MAX_INLINE) return [{ kind: 'text', text }];
  return new InlineReader(text, depth).read();
}

// ---------------------------------------------------------------------------------------------
// Blocks

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)/;
/** A wider table reads as a paragraph. */
export const MAX_COLUMNS = 32;
/** The most cells (the header row included) one table holds. */
export const MAX_CELLS = 2000;
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const isBlank = (line: string): boolean => line.trim().length === 0;

/** A line that starts a block of its own, so it ends a paragraph above it. */
function startsBlock(line: string): boolean {
  return (
    FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line)
  );
}

function tableCells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let index = 0; index < row.length; index += 1) {
    const char = row.charAt(index);
    if (char === '\\' && row[index + 1] === '|') {
      cell += '|';
      index += 1;
    } else if (char === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
}

/** The marker's kind: bullets match bullets of the same character, numbers match `.` or `)`. */
function markerKind(marker: string): string {
  return /\d/.test(marker) ? `n${marker.slice(-1)}` : marker;
}

class BlockReader {
  private index = 0;
  readonly blocks: Block[] = [];
  private readonly lines: readonly string[];
  private readonly depth: number;

  constructor(lines: readonly string[], depth: number) {
    this.lines = lines;
    this.depth = depth;
  }

  private get line(): string | undefined {
    return this.lines[this.index];
  }

  read(): Block[] {
    while (this.index < this.lines.length) {
      const line = this.line ?? '';
      if (isBlank(line)) this.index += 1;
      else this.blocks.push(this.block(line));
    }
    return this.blocks;
  }

  private block(line: string): Block {
    const fence = FENCE.exec(line);
    if (fence !== null) return this.code(fence[1] ?? '```', fence[2] ?? '');
    const heading = HEADING.exec(line);
    if (heading !== null) {
      this.index += 1;
      return {
        kind: 'heading',
        level: (heading[1] ?? '#').length,
        inline: parseInline((heading[2] ?? '').trim()),
      };
    }
    if (RULE.test(line)) {
      this.index += 1;
      return { kind: 'rule' };
    }
    if (this.depth < MAX_DEPTH && QUOTE.test(line)) return this.quote();
    const item = ITEM.exec(line);
    if (this.depth < MAX_DEPTH && item !== null) return this.list(item);
    const table = this.table(line);
    if (table !== null) return table;
    return this.paragraph();
  }

  private code(fence: string, lang: string): Block {
    const body: string[] = [];
    this.index += 1;
    const char = fence.charAt(0);
    while (this.index < this.lines.length) {
      const line = this.line ?? '';
      const trimmed = line.trim();
      if (
        trimmed.length >= fence.length &&
        trimmed.startsWith(fence) &&
        trimmed.replaceAll(char, '').length === 0
      ) {
        this.index += 1;
        return { kind: 'code', lang, text: body.join('\n'), closed: true };
      }
      body.push(line);
      this.index += 1;
    }
    return { kind: 'code', lang, text: body.join('\n'), closed: false };
  }

  private quote(): Block {
    const inner: string[] = [];
    while (this.line !== undefined && QUOTE.test(this.line)) {
      inner.push(this.line.replace(QUOTE, ''));
      this.index += 1;
    }
    return { kind: 'quote', blocks: parseLines(inner, this.depth + 1) };
  }

  private list(first: RegExpExecArray): Block {
    const marker = first[2] ?? '-';
    const kind = markerKind(marker);
    const ordered = /\d/.test(marker);
    const items: Block[][] = [];
    let match: RegExpExecArray | null = first;
    while (match !== null) {
      const line = this.line ?? '';
      const width = match[0].length;
      const content = [line.slice(width)];
      // A continuation is indented past the bullet (two spaces is enough), or blank before one.
      const indent = Math.min(width, (match[1] ?? '').length + 2);
      this.index += 1;
      while (this.line !== undefined) {
        const next = this.line;
        if (isBlank(next)) {
          const after = this.lines[this.index + 1];
          if (!after?.startsWith(' '.repeat(indent))) break;
          content.push('');
          this.index += 1;
          continue;
        }
        if (next.startsWith(' '.repeat(indent))) {
          content.push(next.slice(indent));
          this.index += 1;
          continue;
        }
        // A plain line right after the item's text continues it (a lazy continuation).
        if (!startsBlock(next) && !isBlank(content.at(-1) ?? '')) {
          content.push(next);
          this.index += 1;
          continue;
        }
        break;
      }
      items.push(parseLines(content, this.depth + 1));
      // Blank lines between items keep the list going.
      let peek = this.index;
      while (this.lines[peek] !== undefined && isBlank(this.lines[peek] ?? '')) peek += 1;
      const following = ITEM.exec(this.lines[peek] ?? '');
      if (following !== null && markerKind(following[2] ?? '') === kind) {
        this.index = peek;
        match = following;
      } else match = null;
    }
    return { kind: 'list', ordered, start: ordered ? Number.parseInt(marker, 10) : 1, items };
  }

  private table(line: string): Block | null {
    const divider = this.lines[this.index + 1];
    if (!line.includes('|') || divider === undefined || !TABLE_DIVIDER.test(divider)) return null;
    const header = tableCells(line);
    if (header.length < 2 || header.length > MAX_COLUMNS) return null;
    const align = tableCells(divider).map(alignOf);
    if (align.length !== header.length) return null;
    this.index += 2;
    const rows: (readonly Inline[])[][] = [];
    // Past the cell budget the remaining rows read on as text, so a table cannot balloon.
    const maxRows = Math.floor(MAX_CELLS / header.length) - 1;
    while (
      this.line !== undefined &&
      !isBlank(this.line) &&
      this.line.includes('|') &&
      rows.length < maxRows
    ) {
      const cells = tableCells(this.line);
      rows.push(header.map((_, column) => parseInline(cells[column] ?? '')));
      this.index += 1;
    }
    return { kind: 'table', align, header: header.map((cell) => parseInline(cell)), rows };
  }

  private paragraph(): Block {
    const text: string[] = [];
    while (this.line !== undefined && !isBlank(this.line)) {
      if (text.length > 0 && startsBlock(this.line)) break;
      text.push(this.line.trim());
      this.index += 1;
    }
    return { kind: 'paragraph', inline: parseInline(text.join('\n')) };
  }
}

function parseLines(lines: readonly string[], depth: number): Block[] {
  return new BlockReader(lines, depth).read();
}

/** A reply to blocks. Line endings are normalised; tabs before text count as four spaces. */
export function parseMarkdown(text: string): readonly Block[] {
  const lines = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
  return parseLines(
    lines.map((line) => line.replace(/^\t+/, (tabs) => '    '.repeat(tabs.length))),
    0,
  );
}

/** The plain text of inline nodes, for labels and titles. */
export function inlineText(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case 'text':
        case 'code':
          return node.text;
        case 'break':
          return ' ';
        default:
          return inlineText(node.children);
      }
    })
    .join('');
}

/**
 * A reply cut where no block can run on: at a blank line outside a fence when the next line
 * starts at the margin and is no list item (a list may go on after a blank line). Each section
 * parses alone to the same blocks as the whole, so a streamed reply only reads its last section
 * again as it grows.
 */
export function splitSections(text: string): string[] {
  const lines = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
  const sections: string[] = [];
  let start = 0;
  let fence: string | null = null;
  lines.forEach((line, index) => {
    if (fence !== null) {
      const trimmed = line.trim();
      if (trimmed.startsWith(fence) && trimmed.replaceAll(fence.charAt(0), '').length === 0) {
        fence = null;
      }
      return;
    }
    const open = FENCE.exec(line);
    if (open !== null) {
      fence = open[1] ?? '```';
      return;
    }
    const next = lines[index + 1];
    if (!isBlank(line) || next === undefined || isBlank(next)) return;
    if (/^\s/.test(next) || ITEM.test(next)) return;
    sections.push(lines.slice(start, index + 1).join('\n'));
    start = index + 1;
  });
  sections.push(lines.slice(start).join('\n'));
  return sections;
}

/** Sections already read, newest last; old ones fall out so memory stays bounded. */
const SECTION_CACHE = new Map<string, readonly Block[]>();
const CACHE_SECTIONS = 256;
/** A longer section is read again each time rather than kept. */
const CACHE_LARGEST = 64_000;

/** How many sections the cache holds (for tests). */
export function cachedSections(): number {
  return SECTION_CACHE.size;
}

function remember(section: string, blocks: readonly Block[]): void {
  if (section.length > CACHE_LARGEST) return;
  SECTION_CACHE.set(section, blocks);
  const oldest = SECTION_CACHE.keys().next();
  if (SECTION_CACHE.size > CACHE_SECTIONS && oldest.done !== true) {
    SECTION_CACHE.delete(oldest.value);
  }
}

/** Whether the blocks end in a code fence that has not closed: the section cut inside it. */
function endsOpen(blocks: readonly Block[]): boolean {
  const last = blocks.at(-1);
  return last?.kind === 'code' && !last.closed;
}

/**
 * `parseMarkdown`, reading only sections it has not seen. A section seen before gives back the
 * very same block objects, so the renderer can skip every block that did not change. Only
 * sections followed by another are kept: the last one is still growing while a reply streams.
 * From a section that ends inside an open fence (the cut misread a fence the parser reads
 * otherwise), the rest of the reply is read once as a whole, so the result always equals
 * `parseMarkdown`.
 */
export function parseMarkdownCached(text: string): readonly Block[] {
  const sections = splitSections(text);
  const out: Block[] = [];
  for (const [index, section] of sections.entries()) {
    const last = index === sections.length - 1;
    const known = last ? undefined : SECTION_CACHE.get(section);
    if (known !== undefined) {
      SECTION_CACHE.delete(section);
      SECTION_CACHE.set(section, known);
      out.push(...known);
      continue;
    }
    const blocks = parseMarkdown(section);
    if (!last && endsOpen(blocks)) {
      // The cut misread a fence: read everything from here on once, as a whole, and keep none of
      // it, so a reply full of cuts after such a fence still reads in linear time.
      out.push(...parseMarkdown(sections.slice(index).join('\n')));
      break;
    }
    if (!last) remember(section, blocks);
    out.push(...blocks);
  }
  return out;
}
