import type { PermissionMode } from '@frisket/contracts';

import { cx } from '../../components/cx.ts';
import { PERMISSION_COPY, PERMISSION_ORDER } from './copy.ts';

export interface PermissionModeFieldProps {
  readonly value: PermissionMode;
  readonly onChange: (mode: PermissionMode) => void;
}

/**
 * Which agent actions wait for a yes, as native radios so arrow keys and screen readers work as
 * they do everywhere. Each option says in plain words what runs on its own.
 */
export function PermissionModeField({ value, onChange }: PermissionModeFieldProps) {
  const options = PERMISSION_ORDER.map((mode) => {
    const { label, description } = PERMISSION_COPY[mode];
    const checked = mode === value;
    return (
      <label
        key={mode}
        className={cx(
          'flex cursor-pointer items-start gap-3 rounded-node border p-3 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
          checked ? 'border-ink bg-surface-2' : 'border-line hover:border-ink-3',
        )}
      >
        <input
          type="radio"
          name="permission-mode"
          value={mode}
          checked={checked}
          onChange={() => {
            onChange(mode);
          }}
          aria-describedby={`permission-${mode}-description`}
          className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]"
        />
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-ink">
            {label}
            {mode === 'ask-before-shell' ? (
              <span className="font-normal text-ink-2"> (default)</span>
            ) : null}
          </span>
          <span id={`permission-${mode}-description`} className="text-sm text-ink-2">
            {description}
          </span>
        </span>
      </label>
    );
  });
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-ink">When to ask you</legend>
      {options}
      <p className="text-sm text-ink-2">
        Reading files never asks, and nothing outside the project folder runs without your yes.
      </p>
    </fieldset>
  );
}
