import type { PermissionMode } from '@frisket/contracts';
import { ChevronDown, ShieldCheck, ShieldOff } from 'lucide-react';

import { cx } from '../../components/cx.ts';
import { PERMISSION_COPY, PERMISSION_ORDER, PERMISSION_SHORT } from '../settings/copy.ts';
import { DontAskConfirm } from '../settings/DontAskConfirm.tsx';
import { CHIP_CHEVRON, CHIP_SELECT } from './chip-select.ts';
import { useModeMenu } from './ModeMenu.hooks.ts';

/** The chat's permission mode and how to change it; `mode` is null while settings load. */
export interface ModeChoice {
  readonly mode: PermissionMode | null;
  readonly onChange: (mode: PermissionMode) => void;
}

const NOTE_ID = 'agent-mode-note';

/**
 * The permission mode of the open chat, beside the model. Picking Don't ask opens its warning
 * first, and while it is on the chip says so in words and with a shield icon, not by colour only.
 */
export function ModeMenu({ choice }: { readonly choice: ModeChoice }) {
  const { mode } = choice;
  const { confirming, pick, cancel, confirm, selectRef } = useModeMenu(choice);
  const loose = mode === 'dont-ask';
  const Icon = loose ? ShieldOff : ShieldCheck;
  const options = PERMISSION_ORDER.map((entry) => (
    <option key={entry} value={entry}>
      {PERMISSION_SHORT[entry]}
    </option>
  ));
  return (
    <>
      <label className="relative inline-flex min-w-0 max-w-full">
        <span className="sr-only">When to ask you in this chat</span>
        <Icon
          aria-hidden="true"
          className={cx(
            'pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2',
            loose ? 'text-warn' : 'text-ink-3',
          )}
        />
        <select
          ref={selectRef}
          value={mode ?? ''}
          disabled={mode === null}
          aria-describedby={NOTE_ID}
          title={mode === null ? undefined : PERMISSION_COPY[mode].description}
          onChange={(event) => {
            pick(event.target.value as PermissionMode);
          }}
          className={cx(
            CHIP_SELECT,
            'pl-7',
            loose && 'border-warn bg-warn-soft font-medium text-ink hover:bg-warn-soft',
          )}
        >
          {mode === null ? <option value="">Loading</option> : null}
          {options}
        </select>
        <ChevronDown aria-hidden="true" className={CHIP_CHEVRON} />
      </label>
      <span id={NOTE_ID} className="sr-only">
        {mode === null ? '' : PERMISSION_COPY[mode].description}
      </span>
      <DontAskConfirm
        open={confirming}
        scope="chat"
        returnFocus={selectRef}
        onCancel={cancel}
        onConfirm={confirm}
      />
    </>
  );
}
