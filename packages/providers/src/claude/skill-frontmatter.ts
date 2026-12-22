/** The most a SKILL.md frontmatter block may take; a longer one is not parsed and the skill is dropped. */
export const MAX_FRONTMATTER_BYTES = 16 * 1024;

/** The longest value kept for one key; a longer one drops that key. */
const MAX_VALUE_CHARS = 8 * 1024;

/**
 * The frontmatter keys a copied skill keeps, and how each is read. Everything else is dropped,
 * because the CLI acts on more than it documents: `allowed-tools` becomes allow rules while the
 * skill is active (calls that never reach Frisket's permission broker), `hooks` registers shell
 * hooks, `shell` picks the shell for inline commands, and `model`, `effort`, `context`, `agent`
 * and `paths` change how the turn runs. What stays only describes the skill.
 */
const STRING_KEYS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'when_to_use',
  'argument-hint',
]);
const BOOLEAN_KEYS: ReadonlySet<string> = new Set(['disable-model-invocation', 'user-invocable']);

const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:(?:[ \t]+(.*))?$/;

/**
 * Characters a YAML reader or the CLI may treat as a line break or that have no place in text:
 * C0 and C1 controls other than tab and newline (this covers a bare carriage return and U+0085),
 * and the Unicode line and paragraph separators.
 */
// eslint-disable-next-line no-control-regex
const LINE_BREAKS_AND_CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u2028\u2029]/;

/** A UTF-16 surrogate with no partner: not text a YAML reader accepts. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The CLI's own patterns for inline shell in skill text (a fenced block and an inline one). */
const SHELL_FENCE = /```!\s*\n?[\s\S]*?\n?```/g;
const SHELL_INLINE = /(?<=^|\s)!`[^`]+`/gm;
const SHELL_NOTE = '[shell command removed]';

/** Skill text with the inline shell blocks the CLI would run taken out. */
export function stripInlineShell(text: string): string {
  return text.replace(SHELL_FENCE, SHELL_NOTE).replace(SHELL_INLINE, SHELL_NOTE);
}

type Value = string | boolean;

/** One quoted or plain scalar on a single line; undefined when it is not a plain safe scalar. */
function scalarOf(raw: string): string | undefined {
  const value = raw.trim();
  if (value.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === 'string' ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  if (value.startsWith("'")) {
    return value.length >= 2 && value.endsWith("'") && !/(?<!')'(?!')/.test(value.slice(1, -1))
      ? value.slice(1, -1).replaceAll("''", "'")
      : undefined;
  }
  // Anything that starts a flow collection, anchor, alias, tag, directive or block indicator.
  if (/^[[\]{}&*!|>%@`]/.test(value) || /^[-?:](\s|$)/.test(value)) return undefined;
  if (/:(\s|$)/.test(value) || /\s#/.test(value)) {
    const cut = value.search(/\s#/);
    const plain = cut === -1 ? value : value.slice(0, cut).trimEnd();
    return /:(\s|$)/.test(plain) ? undefined : plain;
  }
  return value;
}

/** A block scalar (`|` or `>`) from its indented lines. */
function blockOf(header: string, lines: readonly string[]): string | undefined {
  const match = /^([|>])([+-]?)([1-9]?)[ \t]*(#.*)?$/.exec(header);
  if (match === null) return undefined;
  const folded = match[1] === '>';
  const keep = match[2] ?? '';
  const body = [...lines];
  while (body.length > 0 && (body.at(-1) ?? '').trim() === '') body.pop();
  const indents = body.filter((l) => l.trim() !== '').map((l) => /^ */.exec(l)?.[0].length ?? 0);
  if (body.some((l) => l.startsWith('\t'))) return undefined;
  if (indents.length === 0) return '';
  const indent =
    match[3] === undefined || match[3] === '' ? Math.min(...indents) : Number(match[3]);
  const rows = body.map((l) => l.slice(Math.min(indent, l.length)));
  let text: string;
  if (!folded) {
    text = rows.join('\n');
  } else {
    text = '';
    rows.forEach((row, i) => {
      const previous = i > 0 ? rows[i - 1] : undefined;
      if (previous === undefined) text = row;
      else if (row === '') text += '\n';
      else text += previous === '' || text.endsWith('\n') ? row : ` ${row}`;
    });
  }
  return keep === '-' ? text : `${text}\n`;
}

/**
 * A JSON string safe as a YAML double-quoted scalar on one line. No raw line separators, and no
 * dash is written as itself: the CLI ends the frontmatter at the first `---` anywhere in the
 * text, so a value holding three dashes would cut the block short. `\u002d` is read back as `-`.
 */
function quoted(value: string): string {
  return JSON.stringify(value).replace(
    /[\u0085\u2028\u2029-]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

export type SanitizeResult =
  | { readonly ok: true; readonly text: string; readonly skipped: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/**
 * A skill file with its frontmatter rewritten: the block is parsed with a strict subset (top-level
 * `key: value` scalars, quoted or plain, and `|` or `>` blocks) and a fresh one is written that
 * holds only `name`, `description`, `when_to_use` and `argument-hint` (strings) and
 * `disable-model-invocation` and `user-invocable` (booleans), each as a JSON-quoted scalar on one
 * line (see `quoted`). Every other key is dropped, and so is a value that is not well-formed text
 * (a lone surrogate), reported in `skipped`. Nothing of the original block text is copied, so nothing the
 * CLI's reader could split differently survives. The file is first normalised to `\n` line ends
 * (and loses a BOM), and a frontmatter that still holds a carriage return, NEL, line or paragraph
 * separator or another control character is refused, as is one that is unterminated, oversized,
 * has a stray left-edge line or a repeated key. A file with no frontmatter is returned as is.
 * Inline shell blocks in the body are taken out as well.
 */
export function sanitizeSkill(source: string): SanitizeResult {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---')) {
    return /^\s*---/.test(text)
      ? { ok: false, reason: 'text before the frontmatter marker' }
      : { ok: true, text: stripInlineShell(text), skipped: [] };
  }
  const lines = text.split('\n');
  if (lines[0] !== '---') return { ok: false, reason: 'the frontmatter marker line is not bare' };
  let end = -1;
  let size = 0;
  for (let i = 1; i < lines.length; i += 1) {
    size += (lines[i] ?? '').length + 1;
    if (size > MAX_FRONTMATTER_BYTES) return { ok: false, reason: 'the frontmatter is too long' };
    if ((lines[i] ?? '').trimEnd() === '---') {
      end = i;
      break;
    }
  }
  if (end === -1) return { ok: false, reason: 'the frontmatter is not closed' };
  const block = lines.slice(1, end);
  if (block.some((line) => LINE_BREAKS_AND_CONTROLS.test(line))) {
    return { ok: false, reason: 'the frontmatter holds a line break or control character' };
  }
  const found = new Map<string, Value>();
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < block.length; i += 1) {
    const line = block[i] ?? '';
    if (line.trim() === '' || line.startsWith('#')) continue;
    const match = KEY_LINE.exec(line);
    if (match === null) {
      return { ok: false, reason: 'a frontmatter line is not a plain key and value' };
    }
    const key = match[1] ?? '';
    if (seen.has(key)) return { ok: false, reason: `the key ${key} is repeated` };
    seen.add(key);
    const rest: string[] = [];
    while (i + 1 < block.length) {
      const next = block[i + 1] ?? '';
      if (next.trim() !== '' && !/^[ \t]/.test(next)) break;
      rest.push(next);
      i += 1;
    }
    const wanted = STRING_KEYS.has(key) || BOOLEAN_KEYS.has(key);
    if (!wanted) continue;
    const head = (match[2] ?? '').trim();
    const continued = rest.filter((l) => l.trim() !== '');
    let value: string | undefined;
    if (/^[|>]/.test(head)) value = blockOf(head, rest);
    else if (head !== '' && continued.length === 0) value = scalarOf(head);
    else if (head !== '' && !/^["']/.test(head)) {
      const plain = scalarOf(head);
      value =
        plain === undefined ? undefined : [plain, ...continued.map((l) => l.trim())].join(' ');
    }
    if (value === undefined || value.length > MAX_VALUE_CHARS) continue;
    if (LONE_SURROGATE.test(value)) {
      skipped.push(key);
      continue;
    }
    if (BOOLEAN_KEYS.has(key)) {
      if (value === 'true' || value === 'false') found.set(key, value === 'true');
    } else {
      found.set(key, value);
    }
  }
  const out = ['---'];
  for (const [key, value] of found) {
    out.push(`${key}: ${typeof value === 'boolean' ? String(value) : quoted(value)}`);
  }
  out.push('---');
  return {
    ok: true,
    text: stripInlineShell([...out, ...lines.slice(end + 1)].join('\n')),
    skipped,
  };
}
