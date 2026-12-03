import type { ProviderDetection } from '@frisket/contracts';
import { LoaderCircle, RotateCw } from 'lucide-react';

import { Button } from '../../components/index.ts';
import { cliStatus } from '../first-boot/cli-status.ts';
import { CliCard } from '../first-boot/CliCard.tsx';
import type { DetectionState } from '../first-boot/FirstBoot.hooks.ts';

export interface DetectionPanelProps {
  readonly state: DetectionState;
  readonly detection: ProviderDetection | undefined;
  readonly onRecheck: () => void;
}

/** The live state of the Claude CLI, the same card first boot shows, with Re-check. */
export function DetectionPanel({ state, detection, onRecheck }: DetectionPanelProps) {
  const loading = state.status === 'loading';
  const status = loading ? null : cliStatus(detection);
  const failure =
    state.status === 'failed' ? (
      <p role="alert" className="text-sm text-ink-2">
        Frisket could not check the CLI. Re-check; if it keeps failing, quit and reopen Frisket.
      </p>
    ) : null;
  return (
    <CliCard compact status={status} detection={detection}>
      <div className="flex flex-col gap-3">
        {failure}
        <div>
          {/* Not disabled while checking, so focus stays on it; the pill above says Checking. */}
          <Button
            icon={loading ? <LoaderCircle className="animate-spin" /> : <RotateCw />}
            onClick={() => {
              if (!loading) onRecheck();
            }}
          >
            Re-check
          </Button>
        </div>
      </div>
    </CliCard>
  );
}
