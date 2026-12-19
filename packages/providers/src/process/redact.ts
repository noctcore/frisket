/** Longest stderr tail kept per CLI child and shown in an error. */
export const STDERR_TAIL_BYTES = 2048;

/**
 * Every pattern here is linear or bounded: runs are capped (`{0,32}`, `{1,256}`) and classes stop
 * at the delimiter that follows them, so a hostile 2 KB tail cannot make a replace take long on
 * the sidecar's single event loop.
 */
const KEYWORD = '(?:token|key|secret|password)';
const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/sk-ant-[\w-]{1,200}/g, 'sk-ant-[redacted]'],
  // `Authorization: Basic abc`, `Authorization: Token abc`, `Authorization: abc`.
  [
    /(Authorization\s{0,8}[=:]\s{0,8}["']?)(?:(?:Bearer|Basic|Token)\s{1,8})?[^\s"']{1,512}/gi,
    '$1[redacted]',
  ],
  [/\b(Bearer)\s{1,8}[\w.~+/=-]{1,512}/gi, '$1 [redacted]'],
  // https://user:password@host
  [/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/:@]{1,256}:[^\s/@]{1,256}@/gi, '$1[redacted]@'],
  // --api-key value, --token=value
  [
    new RegExp(`(--[\\w-]{0,32}${KEYWORD}[\\w-]{0,32}(?:=|\\s{1,8}))[^\\s-][^\\s]{0,255}`, 'gi'),
    '$1[redacted]',
  ],
  // key=value, key: value and "key": "value", with an optional quote around either side.
  // Quoted values may hold escaped quotes or never close; a bare value runs to a space or quote.
  [
    new RegExp(
      `(["']?[\\w-]{0,32}${KEYWORD}[\\w-]{0,32}["']?\\s{0,8}[=:]\\s{0,8})("(?:[^"\\\\\\n]|\\\\.){0,256}"|'(?:[^'\\\\\\n]|\\\\.){0,256}'|"[^"\\n]{0,256}$|'[^'\\n]{0,256}$|[^\\s"']{1,256})`,
      'gim',
    ),
    '$1[redacted]',
  ],
];

/** Blank out anything in CLI output that looks like a credential before a person sees it. */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce((value, [pattern, to]) => value.replace(pattern, to), text);
}

/** Append `chunk` to `tail`, keeping only the last {@link STDERR_TAIL_BYTES} characters. */
export function appendTail(tail: string, chunk: string): string {
  const joined = tail + chunk;
  return joined.length > STDERR_TAIL_BYTES ? joined.slice(-STDERR_TAIL_BYTES) : joined;
}

/**
 * The redacted tail as shown in an error: the last few non-empty lines, within the cap. A tail
 * that was cut at the front loses its first line, whose secret prefix may be gone.
 */
export function describeStderr(tail: string): string {
  const raw = tail.split(/\r?\n/);
  if (tail.length >= STDERR_TAIL_BYTES) raw.shift();
  const lines = raw.map((line) => redactSecrets(line).trim()).filter((line) => line.length > 0);
  return lines.slice(-5).join(' | ').slice(-STDERR_TAIL_BYTES);
}
