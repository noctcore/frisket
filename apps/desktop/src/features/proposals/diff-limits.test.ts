import { describe, expect, it } from 'vitest';

import { openAtStart } from './diff-limits.ts';
import type { DiffFile } from './parse-patch.ts';

/** A changed file with `lines` added lines. */
function file(path: string, lines: number): DiffFile {
  return {
    path,
    oldPath: null,
    change: 'modified',
    binary: false,
    missing: false,
    additions: lines,
    deletions: 0,
    hunks: [
      {
        header: `@@ -0,0 +1,${String(lines)} @@`,
        lines: Array.from({ length: lines }, (_, index) => ({
          kind: 'added' as const,
          text: `line ${String(index)}`,
          oldLine: null,
          newLine: index + 1,
          noNewline: false,
        })),
      },
    ],
  };
}

const opened = (files: DiffFile[]) => {
  const open = openAtStart(files);
  return files.filter((entry) => open.has(entry)).map((entry) => entry.path);
};

describe('openAtStart', () => {
  it('opens files in order while they fit the line budget', () => {
    expect(opened([file('a', 40), file('b', 30), file('c', 15)])).toEqual(['a', 'c']);
  });

  it('never opens a file over 80 lines, and none when the whole diff is over 400', () => {
    expect(opened([file('big', 81), file('small', 3)])).toEqual(['small']);
    expect(
      opened([file('a', 3), ...Array.from({ length: 5 }, (_, i) => file(`f${String(i)}`, 80))]),
    ).toEqual([]);
  });
});
