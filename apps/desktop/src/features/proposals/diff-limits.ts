import { type DiffFile, lineCount } from './parse-patch.ts';

/** A file whose diff has more lines than this starts collapsed. */
export const FILE_COLLAPSE_LINES = 80;
/** When the whole diff has more lines than this, every file starts collapsed. */
export const DIFF_COLLAPSE_LINES = 400;
/** An open file renders this many lines, then offers the next batch: never a whole huge file. */
export const RENDER_STEP = 300;
/** The diff renders this many file rows, then offers the next batch: never thousands at once. */
export const FILE_STEP = 200;
/** A longer line shows this many characters and says how many more it has. */
export const LINE_CHARS = 400;

/** Files open in order at the start until their lines pass this, so a small diff shows whole. */
export const OPEN_BUDGET_LINES = 60;

/**
 * Which files start open: in list order, each file that fits the budget left (a file over
 * `FILE_COLLAPSE_LINES` never does), and none when the whole diff is over `DIFF_COLLAPSE_LINES`.
 */
export function openAtStart(files: readonly DiffFile[]): ReadonlySet<DiffFile> {
  const total = files.reduce((sum, file) => sum + lineCount(file), 0);
  const open = new Set<DiffFile>();
  if (total > DIFF_COLLAPSE_LINES) return open;
  let left = OPEN_BUDGET_LINES;
  for (const file of files) {
    const lines = lineCount(file);
    if (lines === 0 || lines > FILE_COLLAPSE_LINES || lines > left) continue;
    open.add(file);
    left -= lines;
  }
  return open;
}

/** `1 line`, `2 lines`. */
export const plural = (count: number, word: string): string =>
  `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;
