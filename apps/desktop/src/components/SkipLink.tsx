import type { MouseEvent } from 'react';

export interface SkipLinkProps {
  /** The id of the main content, without the hash. */
  readonly target?: string;
  readonly label?: string;
}

/**
 * The first focusable thing on every screen: jumps past the rail to the main content. It moves
 * focus itself instead of following its `#main` href, because the app routes on the URL hash and
 * following the href would navigate away. The target needs `tabIndex={-1}`.
 */
export function SkipLink({ target = 'main', label = 'Skip to content' }: SkipLinkProps) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const element = document.getElementById(target);
    if (element === null) return;
    event.preventDefault();
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'start' });
  };
  return (
    <a
      href={`#${target}`}
      onClick={onClick}
      className="skip-link focus-ring fixed left-4 top-4 z-50 rounded-ctl bg-ink px-4 py-2 text-sm font-medium text-surface shadow-panel"
    >
      {label}
    </a>
  );
}
