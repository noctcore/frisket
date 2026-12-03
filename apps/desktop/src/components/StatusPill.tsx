import { Check, CircleX, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

import { cx } from './cx.ts';

export type StatusTone = 'pass' | 'warn' | 'fail';

export interface StatusPillProps {
  readonly tone: StatusTone;
  /** The word. Defaults to Pass, Warning or Fail; colour alone never carries the status. */
  readonly children?: ReactNode;
  readonly className?: string;
}

const TONES = {
  pass: { icon: Check, word: 'Pass', className: 'bg-pass-soft text-pass' },
  warn: { icon: TriangleAlert, word: 'Warning', className: 'bg-warn-soft text-warn' },
  fail: { icon: CircleX, word: 'Fail', className: 'bg-fail-soft text-fail' },
} as const;

/** A status: an icon plus a word, in the status colour. */
export function StatusPill({ tone, children, className }: StatusPillProps) {
  const { icon: Icon, word, className: toneClass } = TONES[tone];
  return (
    <span
      className={cx(
        'inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-pill px-2 text-sm font-medium forced-colors:border forced-colors:border-[CanvasText]',
        toneClass,
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.25} />
      {children ?? word}
    </span>
  );
}
