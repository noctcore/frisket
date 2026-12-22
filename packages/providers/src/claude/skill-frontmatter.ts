/** The most a SKILL.md frontmatter block may take; a longer one is not parsed and the skill is dropped. */
export const MAX_FRONTMATTER_BYTES = 16 * 1024;

/**
 * The frontmatter keys a copied skill keeps. Everything else is dropped, because the CLI acts on
 * more than it documents: `allowed-tools` becomes allow rules while the skill is active (calls
 * that never reach Frisket's permission broker), `hooks` registers shell hooks, `shell` picks the
 * shell for inline commands, and `model`, `effort`, `context`, `agent` and `paths` change how
 * the turn runs. What stays only describes the skill.
 */
const KEPT_KEYS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'when_to_use',
  'version',
  'license',
  'metadata',
  'compatibility',
  'argument-hint',
  'arguments',
  'disable-model-invocation',
  'user-invocable',
]);

const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:(?:[ \t]|$)/;

/**
 * A skill file with its frontmatter reduced to the keys in `KEPT_KEYS`, or null when the file
 * cannot be handled safely (an unterminated or oversized block, a line at the left edge that is
 * not a `key:` line or comment, a repeated key). A file with no frontmatter is returned as is.
 * The body is untouched; inline `!` commands in it are switched off by the session's settings.
 */
export function sanitizeSkill(source: string): string | null {
  const text = source.replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return text;
  let end = -1;
  let size = 0;
  for (let i = 1; i < lines.length; i += 1) {
    size += (lines[i] ?? '').length + 1;
    if (size > MAX_FRONTMATTER_BYTES) return null;
    if ((lines[i] ?? '').trimEnd() === '---') {
      end = i;
      break;
    }
  }
  if (end === -1) return null;
  const kept: string[] = [];
  const seen = new Set<string>();
  let keeping = false;
  for (const line of lines.slice(1, end)) {
    const key = KEY_LINE.exec(line)?.[1];
    if (key !== undefined) {
      if (seen.has(key)) return null;
      seen.add(key);
      keeping = KEPT_KEYS.has(key);
    } else if (line.length > 0 && !/^[ \t#]/.test(line)) {
      // Not a key, not indented, not a comment: could be a flow scalar continuing, so refuse.
      return null;
    }
    if (keeping) kept.push(line);
  }
  return ['---', ...kept, '---', ...lines.slice(end + 1)].join('\n');
}
