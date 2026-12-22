import { Check, Copy, TriangleAlert } from 'lucide-react';

import { cx } from '../../components/cx.ts';
import { useCopy } from './CopyButton.hooks.ts';

const WORDS = { idle: 'Copy', copied: 'Copied', failed: 'Copy failed' } as const;
const ICONS = { idle: Copy, copied: Check, failed: TriangleAlert } as const;

export interface CopyButtonProps {
  readonly text: string;
  /** What is copied, read after the visible word: "Copy" plus " code" names the button. */
  readonly what: string;
  readonly className?: string;
}

/**
 * A quiet button that copies a text and says so for a moment. The visible word starts the
 * accessible name, and a polite status reads the outcome once, since a changed name is not read.
 */
export function CopyButton({ text, what, className }: CopyButtonProps) {
  const { state, copy } = useCopy(text);
  const Icon = ICONS[state];
  return (
    <>
      <button
        type="button"
        onClick={copy}
        className={cx(
          'press focus-ring inline-flex h-8 shrink-0 items-center gap-1.5 rounded-ctl px-2 text-sm font-medium hover:bg-surface-3 hover:text-ink [&_svg]:size-3.5',
          state === 'failed' ? 'text-warn' : state === 'copied' ? 'text-pass' : 'text-ink-2',
          className,
        )}
      >
        <Icon aria-hidden="true" />
        {WORDS[state]}
        {state === 'idle' ? <span className="sr-only"> {what}</span> : null}
      </button>
      <span role="status" className="sr-only">
        {state === 'idle' ? '' : `${WORDS[state]}: ${what}`}
      </span>
    </>
  );
}
