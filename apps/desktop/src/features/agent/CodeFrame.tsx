import type { ReactNode } from 'react';

import { cx } from '../../components/cx.ts';

/**
 * Code as the panel shows it: mono, left to right and isolated (bidi characters inside cannot
 * reorder what is around them), wrapped anywhere so a long line never widens the panel.
 */
export const CODE_TEXT =
  'mono block whitespace-pre-wrap wrap-anywhere px-3 py-2.5 text-ink [unicode-bidi:isolate]';

export interface CodeFrameProps {
  /** A short mono caption: the language, or what the code is (Command, Input, Result). */
  readonly label: string;
  /** Quiet actions at the caption's end, such as Copy. */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * The frame every block of code in the panel shares: a sunken surface with a caption row, so
 * a reply's code, a step's input and result and a permission's command read as one family.
 */
export function CodeFrame({ label, actions, className, children }: CodeFrameProps) {
  return (
    <div
      className={cx(
        'code-frame min-w-0 overflow-hidden rounded-node border border-line bg-surface-2',
        className,
      )}
    >
      <div className="flex min-h-8 items-center gap-2 border-b border-line py-0.5 pr-1 pl-3">
        <span className="mono min-w-0 flex-1 truncate text-ink-3">{label}</span>
        {actions}
      </div>
      {children}
    </div>
  );
}
