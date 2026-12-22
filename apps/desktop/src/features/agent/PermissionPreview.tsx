import type { PermissionPreview as Preview } from '@frisket/contracts';
import { ChevronDown, Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { cx } from '../../components/cx.ts';
import { CODE_TEXT, CodeFrame } from './CodeFrame.tsx';
import { Marked } from './Marked.tsx';
import { useExpanded } from './PermissionPreview.hooks.ts';
import { clipLine, lineLength, type RevealedLine, revealLines } from './reveal.ts';

/** Values longer than this many lines (or characters) start collapsed to their head. */
const COLLAPSE_LINES = 8;
const COLLAPSE_CHARS = 600;

const count = (n: number): string => n.toLocaleString('en-US');
const plural = (n: number, word: string): string => `${count(n)} ${word}${n === 1 ? '' : 's'}`;

type Shown = readonly RevealedLine[];

/** Characters a revealed text takes on screen, line feeds included. */
const shownLength = (lines: Shown): number =>
  lines.length === 0 ? 0 : lines.reduce((sum, line) => sum + lineLength(line), lines.length - 1);

/**
 * The first lines of `texts` (already revealed), read in order, within the collapse limits:
 * what a collapsed value shows. Texts past the limit come back with no lines.
 */
export function headOf(texts: readonly Shown[]): RevealedLine[][] {
  let lines = COLLAPSE_LINES;
  let chars = COLLAPSE_CHARS;
  return texts.map((text) => {
    const head: RevealedLine[] = [];
    for (const line of text) {
      if (lines <= 0 || chars <= 0) break;
      const clipped = clipLine(line, chars);
      head.push(clipped);
      lines -= 1;
      chars -= lineLength(clipped) + 1;
    }
    return head;
  });
}

/** What a collapsed value hides, for its toggle: "Show 3,412 more characters on 40 more lines". */
export function hiddenAmount(texts: readonly Shown[], heads: readonly Shown[]): string {
  const total = texts.reduce((sum, text) => sum + shownLength(text), 0);
  const shown = heads.reduce((sum, text) => sum + shownLength(text), 0);
  const totalLines = texts.reduce((sum, text) => sum + text.length, 0);
  const shownLines = heads.reduce((sum, text) => sum + text.length, 0);
  const chars = `Show ${plural(total - shown, 'more character')}`;
  const lines = totalLines - shownLines;
  return lines > 0 ? `${chars} on ${plural(lines, 'more line')}` : chars;
}

const isCut = (texts: readonly Shown[], heads: readonly Shown[]): boolean =>
  texts.some((text, index) => shownLength(text) !== shownLength(heads[index] ?? []));

/** A revealed text as shown in a pre: its lines with line feeds between them. */
function ShownLines({ lines }: { readonly lines: Shown }) {
  const nodes = lines.map((line, index) => (
    // Lines are positional: the same text can repeat, and the list never reorders.
    <span key={index}>
      {index > 0 ? '\n' : null}
      <Marked parts={line} />
    </span>
  ));
  return <>{nodes}</>;
}

/**
 * A value that starts collapsed to its head when it is long, with a native toggle that says how
 * much is hidden. Expanded, it scrolls inside its box and takes focus so keys can scroll it.
 */
function Collapsible({
  id,
  long,
  hidden,
  label,
  children,
}: {
  readonly id: string;
  readonly long: boolean;
  readonly hidden: string;
  readonly label: string;
  readonly children: (collapsed: boolean) => ReactNode;
}) {
  const { open, toggle } = useExpanded();
  const collapsed = long && !open;
  return (
    <div className="flex flex-col items-start gap-1">
      <CodeFrame label={label} className="w-full">
        <div
          id={id}
          {...(long && open ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
          className={cx(
            'focus-ring focus-inset w-full overflow-y-auto',
            // Collapsed, the last line fades out so the cut reads as "more below", not as an end.
            collapsed
              ? '[mask-image:linear-gradient(to_bottom,black_75%,transparent)]'
              : 'max-h-96',
          )}
        >
          {children(collapsed)}
        </div>
      </CodeFrame>
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={toggle}
          className="press focus-ring flex min-h-8 items-center gap-1 rounded-ctl px-1 text-sm text-ink-2 hover:text-ink"
        >
          <ChevronDown
            aria-hidden="true"
            className={cx('size-3.5 transition-transform', open ? 'rotate-180' : null)}
          />
          {open ? 'Show less' : hidden}
        </button>
      ) : null}
    </div>
  );
}

// Left to right and isolated, so bidi characters inside cannot reorder what is around them.
const PRE = CODE_TEXT;

/** Lines of a diff side, each marked with its sign so the change reads without colour. */
function DiffLines({ lines: shown, sign }: { readonly lines: Shown; readonly sign: '-' | '+' }) {
  const tone = sign === '-' ? 'text-fail' : 'text-pass';
  const lines = shown.map((line, index) => (
    // Lines are positional: the same text can repeat, and the list never reorders.
    <span key={index} className="block">
      <span aria-hidden="true" className={cx('select-none pr-2', tone)}>
        {sign}
      </span>
      <Marked parts={line} />
    </span>
  ));
  return <>{lines}</>;
}

/** A short line under the value; warn-toned when it is about something the person cannot see. */
function Note({
  warn = false,
  children,
}: {
  readonly warn?: boolean;
  readonly children: ReactNode;
}) {
  const Icon = warn ? TriangleAlert : Info;
  return (
    <p className={cx('flex items-start gap-1.5 text-sm', warn ? 'text-warn' : 'text-ink-2')}>
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** The note for a value that was cut before it reached the prompt. */
function cutNote(
  fullLength: number | undefined,
  shown: number,
  what: string,
  onlyOnce = true,
): string {
  const once = onlyOnce ? ', so it can only be allowed once' : '';
  if (fullLength === undefined || fullLength <= shown) {
    return `Cut short: the full ${what} is longer than shown${once}.`;
  }
  return `Cut short: ${plural(fullLength - shown, 'character')} of the ${what} are not shown${once}.`;
}

export interface PermissionPreviewProps {
  readonly preview: Preview | null;
  /** The provider's short rendering of the input, shown when there is no preview. */
  readonly inputSummary: string;
  /** The summary's length before it was cut; null when it was not cut. */
  readonly inputSummaryFullLength: number | null;
  readonly idBase: string;
}

/**
 * What the call would do: the full command for a shell tool, the removed and added text for a
 * file write, or the input summary for any other tool. Characters that would not show appear as
 * marked stand-ins, and a value that was cut says how much is missing.
 */
export function PermissionPreview({
  preview,
  inputSummary,
  inputSummaryFullLength,
  idBase,
}: PermissionPreviewProps) {
  if (preview === null || preview.kind === 'command') {
    const raw = preview === null ? inputSummary : preview.command;
    // Collapsing works on the text as shown, so a run of padding counts as its short stand-in.
    const text = revealLines(raw);
    const heads = headOf([text]);
    const long = isCut([text], heads);
    return (
      <div className="flex flex-col gap-1">
        <Collapsible
          id={`${idBase}-value`}
          long={long}
          hidden={hiddenAmount([text], heads)}
          label={preview === null ? 'Tool input' : 'Command'}
        >
          {(collapsed) => (
            <pre dir="ltr" className={PRE}>
              {preview === null ? null : (
                <span aria-hidden="true" className="select-none pr-2 text-ink-3">
                  $
                </span>
              )}
              <ShownLines lines={collapsed ? (heads[0] ?? []) : text} />
            </pre>
          )}
        </Collapsible>
        {preview?.background === true ? (
          <Note>Keeps running in the background after the agent moves on.</Note>
        ) : null}
        {preview === null && inputSummaryFullLength !== null ? (
          <Note warn>{cutNote(inputSummaryFullLength, raw.length, 'tool input', false)}</Note>
        ) : null}
        {preview?.truncated === true ? (
          <Note warn>{cutNote(preview.fullLength, raw.length, 'command')}</Note>
        ) : null}
      </div>
    );
  }

  const before = preview.before === undefined ? undefined : revealLines(preview.before);
  const after = revealLines(preview.after);
  const texts = before === undefined ? [after] : [before, after];
  const heads = headOf(texts);
  const long = isCut(texts, heads);
  const [headBefore, headAfter] = before === undefined ? [undefined, heads[0]] : heads;
  return (
    <div className="flex flex-col gap-1">
      <Collapsible
        id={`${idBase}-value`}
        long={long}
        hidden={hiddenAmount(texts, heads)}
        label="Changes"
      >
        {(collapsed) => (
          <>
            {before === undefined ? null : (
              <pre dir="ltr" className={PRE}>
                <span className="sr-only">Removed:</span>
                <DiffLines lines={collapsed ? (headBefore ?? []) : before} sign="-" />
              </pre>
            )}
            {collapsed && (headAfter ?? []).length === 0 ? null : (
              <pre
                dir="ltr"
                className={cx(PRE, before === undefined ? null : 'border-t border-line')}
              >
                <span className="sr-only">{before === undefined ? 'New content:' : 'Added:'}</span>
                <DiffLines lines={collapsed ? (headAfter ?? []) : after} sign="+" />
              </pre>
            )}
          </>
        )}
      </Collapsible>
      {preview.replaceAll === true ? (
        <Note>Replaces every occurrence in the file, not just the first.</Note>
      ) : null}
      {preview.truncated ? (
        <Note warn>
          {cutNote(
            preview.fullLength,
            preview.after.length + (preview.before?.length ?? 0),
            before === undefined ? 'new content' : 'change',
          )}
        </Note>
      ) : null}
    </div>
  );
}
