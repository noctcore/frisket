export interface SkipLinkProps {
  /** The id of the main content, without the hash. */
  readonly target?: string;
  readonly label?: string;
}

/** The first focusable thing on every screen: jumps past the rail to the main content. */
export function SkipLink({ target = 'main', label = 'Skip to content' }: SkipLinkProps) {
  return (
    <a
      href={`#${target}`}
      className="skip-link focus-ring fixed left-4 top-4 z-50 rounded-ctl bg-ink px-4 py-2 text-sm font-medium text-surface shadow-panel"
    >
      {label}
    </a>
  );
}
