import { useRouteContext } from '@tanstack/react-router';

import { ProgressBar } from '../../components/index.ts';
import { useBoot } from './BootScreen.hooks.ts';

/** The start route: checks this Mac for a usable CLI, then moves on. Shown only for a moment. */
export function BootScreen() {
  const { client } = useRouteContext({ from: '__root__' });
  useBoot(client);
  return (
    <div className="mx-auto flex w-full max-w-sm flex-col gap-3 pt-24" aria-busy="true">
      <h1 className="text-md font-semibold text-ink">Opening Frisket</h1>
      <ProgressBar label="Checking for the Claude CLI" />
    </div>
  );
}
