import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';

export interface TopBarProps {
  /** Where the person is, after the product name: "First launch", a project name. */
  readonly crumb?: string;
  /** Makes the product name a link home; off on first boot and onboarding, which come first. */
  readonly homeLink?: boolean;
  /** Centred content, such as the stage tabs. On narrow windows it moves to a second row. */
  readonly center?: ReactNode;
}

/** The mark: a mask sheet with a cut-out window and an accent underline. Decorative. */
function Mark() {
  return (
    <span
      aria-hidden="true"
      className="relative grid size-7 place-items-center rounded-ctl bg-ink forced-colors:border forced-colors:border-[CanvasText]"
    >
      <span className="block h-2.5 w-3.5 rounded-[3px] bg-surface forced-colors:border forced-colors:border-[CanvasText]" />
      <span className="absolute inset-x-1.5 bottom-1 h-0.5 rounded-pill bg-accent forced-colors:bg-[Highlight]" />
    </span>
  );
}

/** The bar across the top of every screen: product name, breadcrumb, and optional centre content. */
export function TopBar({ crumb, homeLink = false, center }: TopBarProps) {
  const brand = (
    <>
      <Mark />
      <span className="text-md font-semibold text-ink">Frisket</span>
    </>
  );
  return (
    <header className="grid min-h-14 grid-cols-[minmax(0,1fr)] items-center gap-x-4 gap-y-2 px-4 py-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className="flex min-w-0 items-center gap-2.5">
        {homeLink ? (
          <Link
            to="/home"
            className="press focus-ring -mx-1 flex items-center gap-2.5 rounded-ctl px-1 py-0.5"
          >
            {brand}
          </Link>
        ) : (
          <span className="flex items-center gap-2.5">{brand}</span>
        )}
        {crumb === undefined ? null : (
          <>
            <span aria-hidden="true" className="text-ink-3">
              /
            </span>
            <span title={crumb} className="truncate text-sm text-ink-2">
              {crumb}
            </span>
          </>
        )}
      </div>
      {center === undefined || center === null ? null : (
        <div className="-mx-4 flex overflow-x-auto px-4 md:mx-0 md:justify-center md:overflow-visible md:px-0">
          {center}
        </div>
      )}
    </header>
  );
}
