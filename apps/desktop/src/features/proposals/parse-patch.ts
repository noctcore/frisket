import type { ProposalFile } from '@frisket/contracts';

/** One line of a hunk: kept as context, added by the turn, or removed by it. */
export interface DiffLine {
  readonly kind: 'context' | 'added' | 'removed';
  readonly text: string;
  /** The line number before the turn, or null for an added line. */
  readonly oldLine: number | null;
  /** The line number after the turn, or null for a removed line. */
  readonly newLine: number | null;
  /** Git's "No newline at end of file" applies to this line. */
  readonly noNewline: boolean;
}

export interface DiffHunk {
  /** The `@@ -a,b +c,d @@ context` line. */
  readonly header: string;
  readonly lines: readonly DiffLine[];
}

/** How a file changed. `renamed` pairs a removed and an added file with the same content. */
export type DiffChange = 'added' | 'modified' | 'deleted' | 'renamed';

export interface DiffFile {
  readonly path: string;
  /** The path before the turn, for a renamed file. */
  readonly oldPath: string | null;
  readonly change: DiffChange;
  /** Git wrote a binary patch: there are no lines to show. */
  readonly binary: boolean;
  readonly hunks: readonly DiffHunk[];
  readonly additions: number;
  readonly deletions: number;
  /** The diff stops before this file (the patch was cut on the wire): only its name is known. */
  readonly missing: boolean;
}

interface Section {
  path: string;
  binary: boolean;
  hunks: DiffHunk[];
}

const C_ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92,
};

/**
 * Read one path as git writes it: plain, or in double quotes with C escapes and octal bytes
 * (`core.quotePath`) when it holds unusual characters. Returns the path and what follows it.
 */
function readPath(text: string): { path: string; rest: string } | null {
  if (!text.startsWith('"')) return null;
  const bytes: number[] = [];
  let index = 1;
  while (index < text.length) {
    const char = text[index] ?? '';
    if (char === '"') {
      return { path: new TextDecoder().decode(new Uint8Array(bytes)), rest: text.slice(index + 1) };
    }
    if (char === '\\') {
      const next = text[index + 1] ?? '';
      const octal = /^[0-7]{3}/.exec(text.slice(index + 1));
      if (octal !== null) {
        bytes.push(Number.parseInt(octal[0], 8));
        index += 4;
        continue;
      }
      bytes.push(C_ESCAPES[next] ?? next.charCodeAt(0));
      index += 2;
      continue;
    }
    bytes.push(...new TextEncoder().encode(char));
    index += 1;
  }
  return null;
}

/** The path of a `diff --git a/P b/P` header. Without renames both sides name the same path. */
export function headerPath(header: string): string | null {
  const rest = header.slice('diff --git '.length);
  const quoted = readPath(rest);
  if (quoted !== null) return quoted.path.replace(/^a\//, '');
  // `a/P b/P`: the two halves have the same length, so P is fixed by the line's length.
  const length = (rest.length - 5) / 2;
  if (!Number.isInteger(length) || length < 1 || !rest.startsWith('a/')) return null;
  return rest.slice(2, 2 + length);
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Split a unified diff into one section per file, in the order git wrote them. */
function sectionsOf(patch: string): Section[] {
  const sections: Section[] = [];
  let section: Section | null = null;
  let hunk: { header: string; lines: DiffLine[] } | null = null;
  let oldLine = 0;
  let newLine = 0;
  for (const raw of patch.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.startsWith('diff --git ')) {
      section = { path: headerPath(line) ?? '', binary: false, hunks: [] };
      sections.push(section);
      hunk = null;
      continue;
    }
    if (section === null) continue;
    if (hunk === null) {
      if (line.startsWith('GIT binary patch') || line.startsWith('Binary files ')) {
        section.binary = true;
        continue;
      }
      if (line.startsWith('+++ ') && section.path === '') {
        const target = line.slice(4);
        section.path = (readPath(target)?.path ?? target).replace(/^b\//, '');
        continue;
      }
    }
    const header = HUNK_HEADER.exec(line);
    if (header !== null && !section.binary) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      hunk = { header: line, lines: [] };
      section.hunks.push(hunk);
      continue;
    }
    if (hunk === null) continue;
    const mark = line[0];
    const text = line.slice(1);
    if (mark === '+') {
      hunk.lines.push({ kind: 'added', text, oldLine: null, newLine, noNewline: false });
      newLine += 1;
    } else if (mark === '-') {
      hunk.lines.push({ kind: 'removed', text, oldLine, newLine: null, noNewline: false });
      oldLine += 1;
    } else if (mark === ' ') {
      hunk.lines.push({ kind: 'context', text, oldLine, newLine, noNewline: false });
      oldLine += 1;
      newLine += 1;
    } else if (mark === '\\') {
      const last = hunk.lines.at(-1);
      if (last !== undefined) hunk.lines[hunk.lines.length - 1] = { ...last, noNewline: true };
    }
  }
  return sections;
}

const count = (hunks: readonly DiffHunk[], kind: DiffLine['kind']): number =>
  hunks.reduce((sum, hunk) => sum + hunk.lines.filter((line) => line.kind === kind).length, 0);

/** The whole text of an added or removed file, for telling a move from two unrelated files. */
function contentOf(file: DiffFile): string | null {
  if (file.binary || file.missing || file.hunks.length === 0) return null;
  return file.hunks.flatMap((hunk) => hunk.lines.map((line) => line.text)).join('\n');
}

/**
 * A removed file and an added one with the same text are shown as one renamed file. The patch
 * itself is made without rename detection (Discard and Apply work per path), so the pairing is
 * the view's own; only exact matches pair, and each file pairs at most once.
 */
function pairRenames(files: readonly DiffFile[]): DiffFile[] {
  const removed = new Map<string, DiffFile[]>();
  for (const file of files) {
    const text = file.change === 'deleted' ? contentOf(file) : null;
    if (text !== null) removed.set(text, [...(removed.get(text) ?? []), file]);
  }
  const paired = new Set<DiffFile>();
  const renamedFrom = new Map<DiffFile, DiffFile>();
  for (const file of files) {
    const text = file.change === 'added' ? contentOf(file) : null;
    const from = text === null ? undefined : removed.get(text)?.find((f) => !paired.has(f));
    if (from === undefined) continue;
    paired.add(from);
    renamedFrom.set(file, from);
  }
  return files.flatMap((file): DiffFile[] => {
    if (paired.has(file)) return [];
    const from = renamedFrom.get(file);
    if (from === undefined) return [file];
    return [
      { ...file, change: 'renamed', oldPath: from.path, hunks: [], additions: 0, deletions: 0 },
    ];
  });
}

/**
 * The proposal's files with their hunks. The files list is complete even when the patch was
 * cut, so a file the patch does not reach is still listed, marked `missing`. Files the patch
 * names but the list does not (it never should) are left out.
 */
export function parsePatch(patch: string, files: readonly ProposalFile[]): DiffFile[] {
  const byPath = new Map<string, Section>();
  for (const section of sectionsOf(patch)) byPath.set(section.path, section);
  const parsed = files.map((file): DiffFile => {
    const section = byPath.get(file.path);
    const hunks = section?.hunks ?? [];
    return {
      path: file.path,
      oldPath: null,
      change: file.change,
      binary: section?.binary ?? false,
      hunks,
      additions: count(hunks, 'added'),
      deletions: count(hunks, 'removed'),
      missing: section === undefined,
    };
  });
  return pairRenames(parsed);
}

/** The lines of one file's diff, for deciding what starts collapsed. */
export function lineCount(file: DiffFile): number {
  return file.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
}
