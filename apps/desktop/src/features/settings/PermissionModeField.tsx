import type { PermissionMode } from '@frisket/contracts';
import { ShieldOff } from 'lucide-react';

import { PERMISSION_COPY, PERMISSION_ORDER } from './copy.ts';
import { DontAskConfirm } from './DontAskConfirm.tsx';
import { useDontAskGate } from './DontAskConfirm.hooks.ts';
import { RadioCards } from './RadioCards.tsx';

export interface PermissionModeFieldProps {
  readonly value: PermissionMode;
  readonly onChange: (mode: PermissionMode) => void;
}

const OPTIONS = PERMISSION_ORDER.map((mode) => ({
  value: mode,
  ...PERMISSION_COPY[mode],
  ...(mode === 'dont-ask'
    ? {
        icon: (
          <ShieldOff
            aria-hidden="true"
            className="mr-1.5 inline size-3.5 -translate-y-px align-middle text-warn"
          />
        ),
      }
    : {}),
}));

/**
 * Which agent actions wait for a yes in new chats. Each option says in plain words what runs on
 * its own; the mode that never asks is saved only after its warning is confirmed.
 */
export function PermissionModeField({ value, onChange }: PermissionModeFieldProps) {
  const { confirming, pick, cancel, confirm } = useDontAskGate(value, onChange);
  return (
    <>
      <RadioCards
        name="permission-mode"
        legend="When to ask you"
        options={OPTIONS}
        value={value}
        defaultValue="ask-before-shell"
        onChange={pick}
        footnote="New chats start in this mode; the menu beside the model in the agent panel changes it for one chat. Reading files inside the project never asks. Outside Don't ask, edits to config and tooling files (package.json, lockfiles, tsconfig, Vite, Tailwind and PostCSS config) always ask first."
      />
      <DontAskConfirm open={confirming} scope="settings" onCancel={cancel} onConfirm={confirm} />
    </>
  );
}
