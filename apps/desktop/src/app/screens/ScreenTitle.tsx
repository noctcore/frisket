import type { ReactNode } from 'react';

export interface ScreenTitleProps {
  /** The screen's one h1. */
  readonly title: string;
  readonly children?: ReactNode;
}

/** The heading block every screen opens with: one h1 and a line on what happens here. */
export function ScreenTitle({ title, children }: ScreenTitleProps) {
  return (
    <header className="flex flex-col gap-1">
      <h1 tabIndex={-1} className="text-lg font-semibold leading-tight text-ink outline-none">
        {title}
      </h1>
      {children === undefined ? null : <p className="max-w-prose text-sm text-ink-2">{children}</p>}
    </header>
  );
}
