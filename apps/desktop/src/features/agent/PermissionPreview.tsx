import type { PermissionPreview as Preview } from '@frisket/contracts';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

import { cx } from '../../components/cx.ts';
import { useExpanded } from './PermissionPreview.hooks.ts';

/** Values longer than this many lines (or characters) start collapsed. */
const COLLAPSE_LINES = 8;
const COLLAPSE_CHARS = 600;

const lineCount = (text: string): number => text.split('\n').length;

function isLong(texts: readonly string[]): boolean {
  const lines = texts.reduce((sum, text) => sum + lineCount(text), 0);
  const chars = texts.reduce((sum, text) => sum + text.length, 0);
  return lines > COLLAPSE_LINES || chars > COLLAPSE_CHARS;
}

/**
 * A block of text that starts collapsed when it is long, with a native toggle that says how
 * much is hidden. Collapsed, the block is clipped to a few lines; the full text stays in the
 * DOM, so find and copy still work.
 */
function Collapsible({
  id,
  long,
  lines,
  label,
  children,
}: {
  readonly id: string;
  readonly long: boolean;
  readonly lines: number;
  readonly label: string;
  readonly children: ReactNode;
}) {
  const { open, toggle } = useExpanded();
  const collapsed = long && !open;
  return (
    <div className="flex flex-col items-start gap-1">
      <div
        id={id}
        // Expanded, a long value scrolls inside the box: it takes focus so keys can scroll it.
        {...(long && open ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
        className={cx(
          'focus-ring w-full overflow-auto rounded-ctl border border-line bg-surface-2',
          // Collapsed, the last lines fade out so the cut reads as "more below", not as an end.
          collapsed
            ? 'max-h-40 overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]'
            : 'max-h-96',
        )}
      >
        {children}
      </div>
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
          {open ? 'Show less' : `Show all ${String(lines)} lines`}
        </button>
      ) : null}
    </div>
  );
}

const PRE = 'mono whitespace-pre-wrap break-words p-2.5 text-ink';

/** Lines of a diff side, each marked with its sign so the change reads without colour. */
function DiffLines({ text, sign }: { readonly text: string; readonly sign: '-' | '+' }) {
  const tone = sign === '-' ? 'text-fail' : 'text-pass';
  const lines = text.split('\n').map((line, index) => (
    // Lines are positional: the same text can repeat, and the list never reorders.
    <span key={index} className="block">
      <span aria-hidden="true" className={cx('select-none pr-2', tone)}>
        {sign}
      </span>
      {line}
    </span>
  ));
  return <>{lines}</>;
}

export interface PermissionPreviewProps {
  readonly preview: Preview | null;
  /** The provider's short rendering of the input, shown when there is no preview. */
  readonly inputSummary: string;
  readonly idBase: string;
}

/**
 * What the call would do: the full command for a shell tool, the removed and added text for a
 * file write, or the input summary for any other tool.
 */
export function PermissionPreview({ preview, inputSummary, idBase }: PermissionPreviewProps) {
  const cut = preview?.truncated === true;
  const note = cut ? (
    <p className="text-sm text-ink-3">Cut short: the full value is longer than shown.</p>
  ) : null;

  if (preview === null || preview.kind === 'command') {
    const text = preview === null ? inputSummary : preview.command;
    return (
      <div className="flex flex-col gap-1">
        <Collapsible
          id={`${idBase}-value`}
          long={isLong([text])}
          lines={lineCount(text)}
          label={preview === null ? 'Tool input' : 'Command'}
        >
          <pre className={PRE}>
            {preview === null ? null : (
              <span aria-hidden="true" className="select-none pr-2 text-ink-3">
                $
              </span>
            )}
            {text}
          </pre>
        </Collapsible>
        {note}
      </div>
    );
  }

  const { before, after } = preview;
  const texts = before === undefined ? [after] : [before, after];
  const lines = texts.reduce((sum, text) => sum + lineCount(text), 0);
  return (
    <div className="flex flex-col gap-1">
      <Collapsible id={`${idBase}-value`} long={isLong(texts)} lines={lines} label="Changes">
        {before === undefined ? null : (
          <pre className={PRE}>
            <span className="sr-only">Removed:</span>
            <DiffLines text={before} sign="-" />
          </pre>
        )}
        <pre className={cx(PRE, before === undefined ? null : 'border-t border-line')}>
          <span className="sr-only">{before === undefined ? 'New content:' : 'Added:'}</span>
          <DiffLines text={after} sign="+" />
        </pre>
      </Collapsible>
      {note}
    </div>
  );
}
