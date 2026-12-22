import { ArrowDown } from 'lucide-react';

/**
 * The way back to the newest message once the person scrolled up. It sits last in the
 * conversation and sticks to the bottom of the view, so it floats over the text without being
 * positioned by hand, and it is gone while the end is in view.
 */
export function ScrollToLatest({
  atEnd,
  onClick,
}: {
  readonly atEnd: boolean;
  readonly onClick: () => void;
}) {
  if (atEnd) return null;
  return (
    <div className="pointer-events-none sticky bottom-0 flex justify-center pt-3">
      <button
        type="button"
        onClick={onClick}
        className="press focus-ring pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-pill border border-line-2 bg-surface px-3 text-sm font-medium text-ink-2 shadow-panel hover:text-ink [&_svg]:size-3.5"
      >
        <ArrowDown aria-hidden="true" />
        Jump to latest
      </button>
    </div>
  );
}
