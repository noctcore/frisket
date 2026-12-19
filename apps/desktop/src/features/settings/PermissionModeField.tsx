import type { PermissionMode } from '@frisket/contracts';

import { PERMISSION_COPY, PERMISSION_ORDER } from './copy.ts';
import { RadioCards } from './RadioCards.tsx';

export interface PermissionModeFieldProps {
  readonly value: PermissionMode;
  readonly onChange: (mode: PermissionMode) => void;
}

const OPTIONS = PERMISSION_ORDER.map((mode) => ({ value: mode, ...PERMISSION_COPY[mode] }));

/** Which agent actions wait for a yes. Each option says in plain words what runs on its own. */
export function PermissionModeField({ value, onChange }: PermissionModeFieldProps) {
  return (
    <RadioCards
      name="permission-mode"
      legend="When to ask you"
      options={OPTIONS}
      value={value}
      defaultValue="ask-before-shell"
      onChange={onChange}
      footnote="Reading files never asks, and nothing outside the project folder runs without your yes."
    />
  );
}
