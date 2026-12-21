import type { ReactNode } from 'react';

import { cx } from '../../components/cx.ts';

export interface RadioCardOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** Said in full under the label, not in a tooltip: what this choice does. */
  readonly description: string;
  /** A decorative icon before the label, for an option that needs a second look. */
  readonly icon?: ReactNode;
}

export interface RadioCardsProps<T extends string> {
  /** Groups the radios; unique on the screen. */
  readonly name: string;
  readonly legend: string;
  readonly options: readonly RadioCardOption<T>[];
  readonly value: T;
  /** The option that ships, marked "(default)". */
  readonly defaultValue: T;
  readonly onChange: (value: T) => void;
  /** A note under the options, for what holds whichever is chosen. */
  readonly footnote?: ReactNode;
}

/**
 * A setting with a few named choices, as native radios so arrow keys and screen readers work as
 * they do everywhere. Each option explains itself inline; the chosen one gets a neutral ink ring.
 */
export function RadioCards<T extends string>({
  name,
  legend,
  options,
  value,
  defaultValue,
  onChange,
  footnote,
}: RadioCardsProps<T>) {
  const cards = options.map(({ value: option, label, description, icon }) => {
    const checked = option === value;
    const descriptionId = `${name}-${option}-description`;
    return (
      <label
        key={option}
        className={cx(
          'flex cursor-pointer items-start gap-3 rounded-node border p-3 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
          checked ? 'border-ink bg-surface-2' : 'border-line hover:border-ink-3',
        )}
      >
        <input
          type="radio"
          name={name}
          value={option}
          checked={checked}
          onChange={() => {
            onChange(option);
          }}
          aria-describedby={descriptionId}
          className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]"
        />
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-ink">
            {icon}
            {label}
            {option === defaultValue ? (
              <span className="font-normal text-ink-2"> (default)</span>
            ) : null}
          </span>
          <span id={descriptionId} className="text-sm text-ink-2">
            {description}
          </span>
        </span>
      </label>
    );
  });
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-ink">{legend}</legend>
      {cards}
      {footnote === undefined ? null : <p className="text-sm text-ink-2">{footnote}</p>}
    </fieldset>
  );
}
