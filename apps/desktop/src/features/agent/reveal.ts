import { MAX_VISIBLE_BLANK_RUN } from '@frisket/contracts';

/** A piece of text as shown: plain, or a visible stand-in for characters that do not show. */
export interface RevealedPart {
  readonly text: string;
  /** True for a stand-in such as "⟨U+202E⟩" or "⟨2000 spaces⟩". */
  readonly marker: boolean;
}

// Bidi overrides and isolates, zero-width characters, the byte order mark, and control
// characters other than tab and line feed. Kept apart from the blank runs below.
const INVISIBLE =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point.
  /[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200D\u2060\u202A-\u202E\u2066-\u2069\uFEFF]/u;

const BLANK_RUN = new RegExp(`[ \\t]{${String(MAX_VISIBLE_BLANK_RUN + 1)},}`, 'u');

const codePoint = (char: string): string =>
  `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

function blankRun(run: string): string {
  const tabs = run.replaceAll(' ', '').length;
  const count = run.length.toLocaleString('en-US');
  if (tabs === 0) return `⟨${count} spaces⟩`;
  if (tabs === run.length) return `⟨${count} tabs⟩`;
  return `⟨${count} spaces and tabs⟩`;
}

/**
 * `text` split into what shows as is and visible stand-ins for what would not show: bidi and
 * zero-width characters and control characters become their code point, and a run of more than
 * 8 blanks becomes its length, so padding cannot push the rest of a line out of view. Display
 * only: the value the agent uses is never changed.
 */
export function revealParts(text: string): RevealedPart[] {
  const parts: RevealedPart[] = [];
  let plain = '';
  const flush = (): void => {
    if (plain.length > 0) parts.push({ text: plain, marker: false });
    plain = '';
  };
  let rest = text;
  while (rest.length > 0) {
    const blank = BLANK_RUN.exec(rest);
    const hidden = INVISIBLE.exec(rest);
    const next =
      blank !== null && (hidden === null || blank.index <= hidden.index) ? blank : hidden;
    if (next === null) {
      plain += rest;
      break;
    }
    plain += rest.slice(0, next.index);
    flush();
    parts.push({
      text: next === blank ? blankRun(next[0]) : `⟨${codePoint(next[0])}⟩`,
      marker: true,
    });
    rest = rest.slice(next.index + next[0].length);
  }
  flush();
  return parts;
}

/** `text` with its hidden characters shown as stand-ins, as one string. */
export function revealText(text: string): string {
  return revealParts(text)
    .map((part) => part.text)
    .join('');
}
