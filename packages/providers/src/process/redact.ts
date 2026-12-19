/** Longest stderr tail kept per CLI child and shown in an error. */
export const STDERR_TAIL_BYTES = 2048;

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/sk-ant-[\w-]+/g, 'sk-ant-[redacted]'],
  [/\b(Bearer)\s+[\w.~+/=-]+/gi, '$1 [redacted]'],
  // key=value and key: value pairs whose key names a credential.
  [/\b([\w-]*(?:token|key|secret|password)[\w-]*)(\s*[=:]\s*)\S+/gi, '$1$2[redacted]'],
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

/** The redacted tail as shown in an error: the last few non-empty lines, within the cap. */
export function describeStderr(tail: string): string {
  const lines = redactSecrets(tail)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.slice(-5).join(' | ').slice(-STDERR_TAIL_BYTES);
}
