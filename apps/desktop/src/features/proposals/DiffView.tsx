import { ChevronRight } from 'lucide-react';
import { memo, type ReactNode, useId } from 'react';

import { cx } from '../../components/cx.ts';
import { highlightLine, type Language, languageOf, type TokenKind } from './highlight.ts';
import { FILE_STEP, LINE_CHARS, openAtStart, plural, RENDER_STEP } from './diff-limits.ts';
import { useFileOpen, useRenderLimit } from './DiffView.hooks.ts';
import { type DiffFile, type DiffHunk, type DiffLine, lineCount } from './parse-patch.ts';

const CHANGE_WORDS: Record<DiffFile['change'], string> = {
  added: 'Added',
  deleted: 'Deleted',
  modified: 'Changed',
  renamed: 'Renamed',
};

const TOKEN_CLASSES: Record<TokenKind, string | undefined> = {
  plain: undefined,
  keyword: 'text-[var(--syntax-keyword)]',
  string: 'text-[var(--syntax-string)]',
  number: 'text-[var(--syntax-number)]',
  tag: 'text-[var(--syntax-tag)]',
  comment: 'italic text-ink-3',
};

const LINE_STYLES: Record<DiffLine['kind'], { sign: string; word: string; row: string }> = {
  added: { sign: '+', word: 'Added', row: 'bg-pass-soft' },
  removed: { sign: '-', word: 'Removed', row: 'bg-fail-soft' },
  context: { sign: ' ', word: '', row: '' },
};

/** The highlighted tokens of one line; wrapping only changes the class around them. */
const Tokens = memo(function Tokens({ text, language }: { text: string; language: Language }) {
  const tokens = highlightLine(text, language).map((token, index) => (
    <span key={index} className={TOKEN_CLASSES[token.kind]}>
      {token.text}
    </span>
  ));
  return <>{tokens}</>;
});

function Code({ text, language, wrap }: { text: string; language: Language; wrap: boolean }) {
  const shown = text.length > LINE_CHARS ? text.slice(0, LINE_CHARS) : text;
  const cut = text.length - shown.length;
  return (
    <span
      className={wrap ? 'min-w-0 flex-1 whitespace-pre-wrap wrap-break-word' : 'whitespace-pre'}
    >
      {shown === '' ? ' ' : <Tokens text={shown} language={language} />}
      {cut > 0 ? (
        <span className="ml-2 rounded-ctl border border-line-2 px-1 not-italic text-ink-2">
          {plural(cut, 'more character')}
        </span>
      ) : null}
    </span>
  );
}

function LineRow({
  line,
  language,
  digits,
  wrap,
}: {
  line: DiffLine;
  language: Language;
  digits: number;
  wrap: boolean;
}) {
  const style = LINE_STYLES[line.kind];
  const number = (value: number | null) => (
    <span
      aria-hidden="true"
      className="shrink-0 select-none text-right text-ink-3"
      style={{ minWidth: `${String(digits)}ch` }}
    >
      {value ?? ''}
    </span>
  );
  return (
    <div
      className={cx('flex gap-3 pr-4 pl-3', !wrap && 'min-w-max', style.row)}
      data-kind={line.kind}
    >
      {number(line.oldLine)}
      {number(line.newLine)}
      <span className="w-3 shrink-0 select-none text-center font-semibold text-ink">
        <span aria-hidden="true">{style.sign}</span>
        {style.word === '' ? null : <span className="sr-only">{style.word}: </span>}
      </span>
      <Code text={line.text} language={language} wrap={wrap} />
      {line.noNewline ? <span className="text-ink-3">(no newline at end of file)</span> : null}
    </div>
  );
}

/** `Lines 3 to 9`, from the hunk's own numbers, then the code line git shows as context. */
function hunkLabel(hunk: DiffHunk): { lines: string; context: string } {
  const side = (pick: (line: DiffLine) => number | null) =>
    hunk.lines.map(pick).filter((value): value is number => value !== null);
  const after = side((line) => line.newLine);
  const numbers = after.length > 0 ? after : side((line) => line.oldLine);
  const first = numbers[0];
  const last = numbers.at(-1);
  const where =
    first === undefined || last === undefined
      ? 'Lines'
      : first === last
        ? `Line ${String(first)}`
        : `Lines ${String(first)} to ${String(last)}`;
  return {
    lines: after.length > 0 ? where : `${where}, before the turn`,
    context: hunk.header.replace(/^@@[^@]*@@ ?/, ''),
  };
}

function FileBody({ file, wrap }: { file: DiffFile; wrap: boolean }) {
  const [limit, more] = useRenderLimit();
  if (file.missing) {
    return (
      <p className="px-4 py-3 text-sm text-ink-2">
        The diff was cut before this file, so only its name is shown here.
      </p>
    );
  }
  if (file.binary) {
    return (
      <p className="px-4 py-3 text-sm text-ink-2">A binary file: there are no lines to show.</p>
    );
  }
  const language = languageOf(file.path);
  const lines = lineCount(file);
  let highest = 0;
  for (const hunk of file.hunks) {
    for (const line of hunk.lines)
      highest = Math.max(highest, line.oldLine ?? 0, line.newLine ?? 0);
  }
  const digits = Math.max(2, String(highest).length);
  const rows: ReactNode[] = [];
  let left = limit;
  for (const [hunkIndex, hunk] of file.hunks.entries()) {
    if (left <= 0) break;
    const label = hunkLabel(hunk);
    rows.push(
      <div
        key={`h${String(hunkIndex)}`}
        className="flex gap-3 border-y border-line bg-surface-2 px-3 py-0.5 first:border-t-0"
      >
        <span className="shrink-0 font-medium text-ink-2">{label.lines}</span>
        <span className={cx('text-ink-3', wrap ? 'min-w-0 truncate' : 'whitespace-pre')}>
          {label.context}
        </span>
      </div>,
    );
    for (const [lineIndex, line] of hunk.lines.slice(0, left).entries()) {
      rows.push(
        <LineRow
          key={`${String(hunkIndex)}:${String(lineIndex)}`}
          line={line}
          language={language}
          digits={digits}
          wrap={wrap}
        />,
      );
    }
    left -= hunk.lines.length;
  }
  const hidden = lines - limit;
  const nextBatch = Math.min(hidden, RENDER_STEP).toLocaleString();
  return (
    <div>
      {wrap ? (
        <div className="mono py-1 text-mono leading-6">{rows}</div>
      ) : (
        // Long lines scroll sideways; the scroller takes focus so the keyboard can scroll it.
        <div
          role="region"
          aria-label={`Lines of ${file.path}`}
          tabIndex={0}
          className="focus-ring focus-inset overflow-x-auto"
        >
          <div className="mono min-w-max py-1 text-mono leading-6">{rows}</div>
        </div>
      )}
      {hidden > 0 ? (
        <ShowMore
          hidden={plural(hidden, 'more line')}
          label={`Show ${nextBatch} more`}
          onMore={more}
        />
      ) : null}
    </div>
  );
}

/** Says what is not rendered yet and renders the next batch. */
function ShowMore({
  hidden,
  label,
  onMore,
}: {
  readonly hidden: string;
  readonly label: string;
  readonly onMore: () => void;
}) {
  return (
    <div className="flex items-center gap-3 border-t border-line px-4 py-2">
      <span className="text-sm text-ink-2">{hidden} not shown.</span>
      <button
        type="button"
        onClick={onMore}
        className="press focus-ring rounded-ctl px-1 text-sm font-medium text-ink underline decoration-ink-3 underline-offset-2 hover:decoration-ink"
      >
        {label}
      </button>
    </div>
  );
}

/** The path with its folder dimmed: the folder gives way first when the row is narrow. */
function FilePath({ path }: { path: string }) {
  const slash = path.lastIndexOf('/');
  const folder = path.slice(0, slash + 1);
  const name = path.slice(slash + 1);
  return (
    <span className="flex min-w-0" title={path}>
      {folder === '' ? null : (
        // Right to left, so a long folder loses its start and keeps the part next to the name.
        // It gives way long before the name does, which truncates only in a very narrow panel.
        <span className="min-w-0 truncate text-left text-ink-3 [direction:rtl] [flex-shrink:1000]">
          <bdi>{folder}</bdi>
        </span>
      )}
      <span className="min-w-0 truncate text-ink">{name}</span>
    </span>
  );
}

function ChangeTag({ change }: { change: DiffFile['change'] }) {
  return (
    <span className="shrink-0 rounded-ctl border border-line-2 px-1.5 text-sm leading-5 font-medium text-ink-2">
      {CHANGE_WORDS[change]}
    </span>
  );
}

/** `+4 -1`, leaving out a side with nothing, so an added file does not show a red -0. */
export function Counts({ additions, deletions }: { additions: number; deletions: number }) {
  if (additions + deletions === 0) return null;
  const spoken = [
    additions > 0 ? `${plural(additions, 'line')} added` : '',
    deletions > 0 ? `${plural(deletions, 'line')} removed` : '',
  ].filter((part) => part !== '');
  return (
    <span className="mono shrink-0 text-mono">
      <span aria-hidden="true">
        {additions > 0 ? <span className="text-pass">+{additions}</span> : null}
        {additions > 0 && deletions > 0 ? ' ' : null}
        {deletions > 0 ? <span className="text-fail">-{deletions}</span> : null}
      </span>
      <span className="sr-only">, {spoken.join(', ')}</span>
    </span>
  );
}

/** A rename with the same content has no lines to open, so its row is plain text. */
function RenamedRow({ file }: { file: DiffFile }) {
  return (
    <li className="flex min-h-11 items-center gap-2 border-b border-line px-3 py-2 last:border-b-0">
      <span aria-hidden="true" className="size-4 shrink-0" />
      <ChangeTag change="renamed" />
      <span className="mono flex min-w-0 flex-1 flex-wrap items-center gap-x-2 text-mono">
        <span className="flex min-w-0 items-center gap-2">
          <FilePath path={file.oldPath ?? ''} />
          <span aria-hidden="true" className="text-ink-3">
            →
          </span>
          <span className="sr-only"> to </span>
        </span>
        <FilePath path={file.path} />
      </span>
      <span className="shrink-0 text-sm text-ink-3 @max-[480px]:sr-only">same content</span>
    </li>
  );
}

function FileRow({
  file,
  initiallyOpen,
  wrap,
}: {
  file: DiffFile;
  initiallyOpen: boolean;
  wrap: boolean;
}) {
  const [open, toggle] = useFileOpen(initiallyOpen);
  const bodyId = useId();
  if (file.change === 'renamed') return <RenamedRow file={file} />;
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={toggle}
        className="press focus-ring focus-inset flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-left hover:bg-surface-2"
      >
        <ChevronRight
          aria-hidden="true"
          className={cx('size-4 shrink-0 text-ink-3', open && 'rotate-90')}
        />
        <ChangeTag change={file.change} />
        {/* In a narrow panel the path takes its own line under the tag and the counts. */}
        <span className="mono min-w-0 flex-1 text-mono @max-[320px]:order-last @max-[320px]:basis-full @max-[320px]:pl-6">
          <FilePath path={file.path} />
        </span>
        <span className="shrink-0 @max-[320px]:ml-auto">
          <Counts additions={file.additions} deletions={file.deletions} />
        </span>
      </button>
      <div id={bodyId} hidden={!open} className="border-t border-line">
        {open ? <FileBody file={file} wrap={wrap} /> : null}
      </div>
    </li>
  );
}

export interface DiffViewProps {
  readonly files: readonly DiffFile[];
  /** Says which change this is, for the list's name. */
  readonly label: string;
  /** Long lines wrap instead of scrolling sideways. */
  readonly wrap: boolean;
  /** File rows per batch; tests pass a small one. */
  readonly fileStep?: number;
}

/**
 * The unified diff, one collapsible row per file. Added and removed lines carry a + or - in the
 * gutter and a spoken word, besides their tint, so the diff reads without colour (forced colors
 * drop the tints). Large diffs start collapsed and open files render in batches.
 */
export function DiffView({ files, label, wrap, fileStep = FILE_STEP }: DiffViewProps) {
  const [limit, more] = useRenderLimit(fileStep);
  const open = openAtStart(files);
  const hidden = Math.max(0, files.length - limit);
  const rows = files
    .slice(0, limit)
    .map((file) => (
      <FileRow
        key={`${file.oldPath ?? ''}>${file.path}`}
        file={file}
        initiallyOpen={open.has(file)}
        wrap={wrap}
      />
    ));
  return (
    <div className="overflow-hidden rounded-node border border-line bg-surface">
      <ul aria-label={label}>{rows}</ul>
      {hidden > 0 ? (
        <ShowMore
          hidden={plural(hidden, 'more file')}
          label={`Show ${Math.min(hidden, fileStep)} more files`}
          onMore={more}
        />
      ) : null}
    </div>
  );
}
