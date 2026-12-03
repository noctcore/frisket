import { type HTMLAttributes, type ReactNode, useId } from 'react';

import { cx } from './cx.ts';

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** A heading for the island; it also names the region. */
  readonly title?: ReactNode;
  /** Controls at the end of the header row. */
  readonly actions?: ReactNode;
  readonly as?: 'section' | 'aside' | 'div';
  /** Leave out the body padding, for content that runs to the edges (lists, tables). */
  readonly flush?: boolean;
}

/** A floating island: the chrome that sits above the dot table. */
export function Panel({
  title,
  actions,
  as: Tag = 'section',
  flush = false,
  className,
  children,
  ...rest
}: PanelProps) {
  const headingId = useId();
  const hasHeader = title !== undefined || actions !== undefined;
  const header = hasHeader ? (
    <header className="flex min-h-12 items-center gap-3 border-b border-line px-4 py-2">
      {title === undefined ? null : (
        <h2 id={headingId} className="text-md font-semibold text-ink">
          {title}
        </h2>
      )}
      <div className="ml-auto flex items-center gap-1">{actions}</div>
    </header>
  ) : null;
  return (
    <Tag
      aria-labelledby={title === undefined || Tag === 'div' ? undefined : headingId}
      className={cx('rounded-panel border border-line bg-surface text-ink shadow-panel', className)}
      {...rest}
    >
      {header}
      <div className={flush ? undefined : 'p-4'}>{children}</div>
    </Tag>
  );
}
