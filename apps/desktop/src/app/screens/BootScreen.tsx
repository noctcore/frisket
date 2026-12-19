import { useRouteContext } from '@tanstack/react-router';
import { RotateCw } from 'lucide-react';

import { Button, ProgressBar } from '../../components/index.ts';
import { useBoot } from './BootScreen.hooks.ts';

export interface BootScreenProps {
  /** The screen to return to once the check passes, from a reload on that screen. */
  readonly next?: string;
}

/** The start route: checks for a usable CLI and reads the settings, then moves on. */
export function BootScreen({ next }: BootScreenProps) {
  const { client, boot } = useRouteContext({ from: '__root__' });
  const { timedOut, retry } = useBoot(client, boot, next);
  if (timedOut) {
    return (
      <div className="mx-auto flex w-full max-w-sm flex-col gap-3 pt-24">
        <h1 tabIndex={-1} className="text-md font-semibold text-ink outline-none">
          Frisket is not answering
        </h1>
        <p role="alert" className="text-sm text-ink-2">
          The background helper has not replied yet. It may still be starting; try again, and if
          this keeps happening, restart Frisket.
        </p>
        <div>
          <Button variant="primary" icon={<RotateCw />} onClick={retry}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-3 pt-24" aria-busy="true">
      <h1 tabIndex={-1} className="text-md font-semibold text-ink outline-none">
        Opening Frisket
      </h1>
      <ProgressBar label="Checking for the Claude CLI" />
    </div>
  );
}
