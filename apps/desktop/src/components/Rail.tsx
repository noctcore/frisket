import type { ReactNode } from 'react';

import { cx } from './cx.ts';

export interface RailItem {
  readonly id: string;
  /** A short visible label, one word: the rail is for recognition, not recall. */
  readonly label: string;
  readonly icon: ReactNode;
}

export interface RailProps {
  /** Names the navigation landmark. */
  readonly label: string;
  /** The fixed core: Pages, Layers, Tokens. */
  readonly core: readonly RailItem[];
  /** The current stage's panels, after a divider. */
  readonly stage?: readonly RailItem[];
  /** Pinned to the bottom, for example Help. */
  readonly footer?: readonly RailItem[];
  readonly current: string;
  readonly onSelect: (id: string) => void;
  readonly className?: string;
}

interface RailGroupProps {
  readonly items: readonly RailItem[];
  readonly current: string;
  readonly onSelect: (id: string) => void;
}

function RailGroup({ items, current, onSelect }: RailGroupProps) {
  const buttons = items.map((item) => {
    const active = item.id === current;
    return (
      <li key={item.id}>
        <button
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => {
            onSelect(item.id);
          }}
          className={cx(
            'press focus-ring flex w-14 flex-col items-center gap-1 rounded-node-sm px-1 py-2 text-sm leading-none [&_svg]:size-[18px]',
            active
              ? 'bg-surface-3 font-medium text-ink ring-1 ring-line-2 forced-colors:ring-[Highlight]'
              : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
          )}
        >
          <span aria-hidden="true">{item.icon}</span>
          {item.label}
        </button>
      </li>
    );
  });
  return <ul className="flex flex-col items-center gap-1">{buttons}</ul>;
}

const DIVIDER = <hr aria-hidden="true" className="mx-auto my-2 w-8 border-line" />;

/** The 64 px rail: a floating island of short labelled icons on the left of every stage. */
export function Rail({ label, core, stage, footer, current, onSelect, className }: RailProps) {
  const stageGroup =
    stage === undefined || stage.length === 0 ? null : (
      <>
        {DIVIDER}
        <RailGroup items={stage} current={current} onSelect={onSelect} />
      </>
    );
  const footerGroup =
    footer === undefined || footer.length === 0 ? null : (
      <>
        {DIVIDER}
        <RailGroup items={footer} current={current} onSelect={onSelect} />
      </>
    );
  return (
    <nav
      aria-label={label}
      className={cx(
        'flex w-16 flex-col rounded-panel border border-line bg-surface py-1 shadow-panel',
        className,
      )}
    >
      <RailGroup items={core} current={current} onSelect={onSelect} />
      {stageGroup}
      {footerGroup}
    </nav>
  );
}
