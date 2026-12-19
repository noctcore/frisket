/**
 * A small syntax highlighter for the proposal diff: one line at a time, by file type, with no
 * state between lines. It only tints words; the diff stays readable without it (forced colors
 * drop the tints, and the +/- gutter carries the meaning).
 */

export type TokenKind = 'plain' | 'keyword' | 'string' | 'number' | 'comment' | 'tag';

export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
}

export type Language = 'script' | 'css' | 'markup' | 'plain';

const SCRIPT = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'json', 'jsonc']);
const CSS = new Set(['css', 'scss', 'pcss']);
const MARKUP = new Set(['html', 'htm', 'svg', 'xml', 'vue', 'astro']);

/** Which tokenizer a file gets, from its extension. */
export function languageOf(path: string): Language {
  const name = path.split('/').at(-1) ?? '';
  const dot = name.lastIndexOf('.');
  const extension = dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
  if (SCRIPT.has(extension)) return 'script';
  if (CSS.has(extension)) return 'css';
  if (MARKUP.has(extension)) return 'markup';
  return 'plain';
}

const SCRIPT_KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'of',
  'readonly',
  'return',
  'satisfies',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'yield',
]);

interface Rule {
  readonly kind: TokenKind;
  readonly pattern: RegExp;
}

const STRING = /"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?/y;

const RULES: Readonly<Record<Exclude<Language, 'plain'>, readonly Rule[]>> = {
  script: [
    { kind: 'comment', pattern: /\/\/.*|\/\*[\s\S]*?(?:\*\/|$)/y },
    { kind: 'string', pattern: STRING },
    { kind: 'number', pattern: /\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)n?\b/iy },
    // A JSX element name right after `<` or `</`.
    { kind: 'tag', pattern: /(?<=<\/?)[A-Za-z][\w.-]*/y },
    { kind: 'plain', pattern: /[A-Za-z_$][\w$]*/y },
  ],
  css: [
    { kind: 'comment', pattern: /\/\*[\s\S]*?(?:\*\/|$)/y },
    { kind: 'string', pattern: STRING },
    { kind: 'keyword', pattern: /@[\w-]+|!important/y },
    { kind: 'number', pattern: /#[\da-f]{3,8}\b|-?\d*\.?\d+(?:[a-z]+|%)?/iy },
    { kind: 'plain', pattern: /[\w-]+/y },
  ],
  markup: [
    { kind: 'comment', pattern: /<!--[\s\S]*?(?:-->|$)/y },
    { kind: 'string', pattern: /"[^"]*"?|'[^']*'?/y },
    { kind: 'tag', pattern: /(?<=<\/?)[A-Za-z][\w:.-]*/y },
    { kind: 'plain', pattern: /[\w-]+/y },
  ],
};

/** A line inside a doc comment: it starts with `/**`, or with `*` followed by a space or `/`. */
const COMMENT_CONTINUATION = /^\s*(?:\/\*\*|\*(?:\s|\/|$))/;

/** Split one line into tokens. Adjacent plain text is merged, so the output stays small. */
export function highlightLine(text: string, language: Language): readonly Token[] {
  if (language === 'plain' || text.length === 0) return [{ kind: 'plain', text }];
  if (language !== 'markup' && COMMENT_CONTINUATION.test(text)) {
    return [{ kind: 'comment', text }];
  }
  const rules = RULES[language];
  const tokens: Token[] = [];
  const push = (kind: TokenKind, piece: string) => {
    const last = tokens.at(-1);
    if (last?.kind === kind) tokens[tokens.length - 1] = { kind, text: last.text + piece };
    else tokens.push({ kind, text: piece });
  };
  let index = 0;
  while (index < text.length) {
    let matched = false;
    for (const { kind, pattern } of rules) {
      pattern.lastIndex = index;
      const match = pattern.exec(text);
      if (match === null || match[0].length === 0) continue;
      const word = match[0];
      const resolved =
        kind === 'plain' && language === 'script' && SCRIPT_KEYWORDS.has(word) ? 'keyword' : kind;
      push(resolved, word);
      index += word.length;
      matched = true;
      break;
    }
    if (!matched) {
      push('plain', text[index] ?? '');
      index += 1;
    }
  }
  return tokens;
}
