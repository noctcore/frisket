import type { ReactNode } from 'react';

import { cx } from '../../components/cx.ts';

export interface InspectorProps {
  readonly className?: string;
  /** The inspector's sections, top to bottom; a new section joins as one more child. */
  readonly children: ReactNode;
}

/**
 * The workspace's inspector: a column of sections about the selection, each its own island.
 * Today it holds the Selection section; the proposal and its diff join as their own sections.
 */
export function Inspector({ className, children }: InspectorProps) {
  return (
    <aside aria-label="Inspector" className={cx('flex min-w-0 flex-col gap-3', className)}>
      {children}
    </aside>
  );
}
