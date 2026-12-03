/** Joins class names, skipping false, null and undefined. */
export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter((part) => typeof part === 'string' && part.length > 0).join(' ');
}
