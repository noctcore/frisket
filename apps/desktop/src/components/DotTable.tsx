import type { HTMLAttributes } from 'react';

import { cx } from './cx.ts';

export type DotTableProps = HTMLAttributes<HTMLDivElement>;

/** The cool grey dot table every screen sits on. Chrome floats above it as islands. */
export function DotTable({ className, children, ...rest }: DotTableProps) {
  return (
    <div className={cx('dot-table', className)} {...rest}>
      {children}
    </div>
  );
}
