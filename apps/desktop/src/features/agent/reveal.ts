import { hiddenTextPattern } from '@frisket/contracts';

/** A piece of text as shown: plain, or a visible stand-in for characters that do not show. */
export interface RevealedPart {
  readonly text: string;
  /** True for a stand-in such as "⟨U+202E⟩" or "⟨2,000 spaces⟩". */
  readonly marker: boolean;
}

const codePoint = (char: string): string =>
  `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

function blankRun(run: string): string {
  const chars = Array.from(run);
  const count = chars.length.toLocaleString('en-US');
  if (chars.every((char) => char === ' ')) return `⟨${count} spaces⟩`;
  if (chars.every((char) => char === '\t')) return `⟨${count} tabs⟩`;
  return `⟨${count} blanks⟩`;
}

/**
 * `text` split into what shows as is and visible stand-ins for what would not show: each hidden
 * character (as contracts define it, the same check that refuses a session approval) becomes its
 * code point, and a run of more than 8 blanks becomes its length, so padding cannot push the
 * rest of a line out of view. Display only: the value the agent uses is never changed.
 */
export function revealParts(text: string): RevealedPart[] {
  const parts: RevealedPart[] = [];
  let from = 0;
  for (const match of text.matchAll(hiddenTextPattern())) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), marker: false });
    const blank = match.groups?.blank;
    parts.push({
      text: blank === undefined ? `⟨${codePoint(match[0])}⟩` : blankRun(blank),
      marker: true,
    });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), marker: false });
  return parts;
}

/** `text` with its hidden characters shown as stand-ins, as one string. */
export function revealText(text: string): string {
  return revealParts(text)
    .map((part) => part.text)
    .join('');
}

/** One shown line: its parts, with no line feed inside. */
export type RevealedLine = readonly RevealedPart[];

/** `text` revealed and split at its line feeds (stand-ins never contain one). */
export function revealLines(text: string): RevealedLine[] {
  const lines: RevealedPart[][] = [[]];
  for (const part of revealParts(text)) {
    if (part.marker) {
      lines.at(-1)?.push(part);
      continue;
    }
    part.text.split('\n').forEach((piece, index) => {
      if (index > 0) lines.push([]);
      if (piece.length > 0) lines.at(-1)?.push({ text: piece, marker: false });
    });
  }
  return lines;
}

/** How many characters a line takes on screen, stand-ins counted as shown. */
export const lineLength = (line: RevealedLine): number =>
  line.reduce((sum, part) => sum + part.text.length, 0);

/** The first `max` shown characters of a line; a stand-in is kept whole or left out. */
export function clipLine(line: RevealedLine, max: number): RevealedPart[] {
  const clipped: RevealedPart[] = [];
  let left = max;
  for (const part of line) {
    if (left <= 0) break;
    if (part.text.length <= left) {
      clipped.push(part);
      left -= part.text.length;
    } else {
      if (!part.marker) clipped.push({ text: part.text.slice(0, left), marker: false });
      break;
    }
  }
  return clipped;
}
