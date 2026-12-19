import type { ProposalMode } from '@frisket/contracts';

import { PROPOSAL_MODE_COPY, PROPOSAL_MODE_ORDER } from './copy.ts';
import { RadioCards } from './RadioCards.tsx';

export interface ProposalModeFieldProps {
  readonly value: ProposalMode;
  readonly onChange: (mode: ProposalMode) => void;
}

const OPTIONS = PROPOSAL_MODE_ORDER.map((mode) => ({ value: mode, ...PROPOSAL_MODE_COPY[mode] }));

/** What happens to the agent's change when a turn ends, explained inline for each choice. */
export function ProposalModeField({ value, onChange }: ProposalModeFieldProps) {
  return (
    <RadioCards
      name="proposal-mode"
      legend="When a turn changes files"
      options={OPTIONS}
      value={value}
      defaultValue="propose-first"
      onChange={onChange}
      footnote="Either way every change is one git commit you can undo, and the next request waits until the last change is applied or discarded."
    />
  );
}
