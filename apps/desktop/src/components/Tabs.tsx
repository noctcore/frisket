import { type KeyboardEvent, type ReactNode, useId } from 'react';

import { cx } from './cx.ts';
import { roveFocus } from './roving.ts';

export interface TabItem<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly content: ReactNode;
}

export interface TabsProps<T extends string> {
  /** Names the tab list for screen readers. */
  readonly label: string;
  readonly items: readonly TabItem<T>[];
  readonly value: T;
  readonly onChange: (value: T) => void;
  readonly className?: string;
  readonly panelClassName?: string;
}

/**
 * Tabs with automatic activation: arrow keys move focus and show that tab's panel, Home and End
 * jump to the ends, Tab leaves the list for the panel. The current tab is a filled ink pill.
 */
export function Tabs<T extends string>({
  label,
  items,
  value,
  onChange,
  className,
  panelClassName,
}: TabsProps<T>) {
  const base = useId();
  const selectedIndex = Math.max(
    items.findIndex((item) => item.value === value),
    0,
  );
  const selected = items[selectedIndex];
  const tabId = (index: number) => `${base}-tab-${String(index)}`;
  const panelId = `${base}-panel`;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = roveFocus(event, '[role="tab"]', selectedIndex);
    const item = target === null ? undefined : items[target];
    if (item !== undefined) onChange(item.value);
  };
  const tabs = items.map((item, index) => {
    const current = index === selectedIndex;
    return (
      <button
        key={item.value}
        type="button"
        role="tab"
        id={tabId(index)}
        aria-selected={current}
        aria-controls={current ? panelId : undefined}
        tabIndex={current ? 0 : -1}
        onClick={() => {
          onChange(item.value);
        }}
        className={cx(
          'tab press focus-ring h-8 whitespace-nowrap rounded-[6px] border border-transparent px-4 text-sm font-medium',
          current ? 'bg-ink text-surface' : 'text-ink-2 hover:bg-surface-3 hover:text-ink',
        )}
      >
        {item.label}
      </button>
    );
  });
  return (
    <div className={cx('flex flex-col gap-3', className)}>
      <div
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="inline-flex w-fit items-center gap-1 rounded-node-sm border border-line bg-surface p-1"
      >
        {tabs}
      </div>
      <div
        role="tabpanel"
        id={panelId}
        aria-labelledby={tabId(selectedIndex)}
        tabIndex={0}
        className={cx('focus-ring rounded-ctl', panelClassName)}
      >
        {selected?.content}
      </div>
    </div>
  );
}
