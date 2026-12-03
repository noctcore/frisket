import { ArrowRight, RotateCw } from 'lucide-react';

import { Button } from '../../components/index.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { canContinue, type CliStatus, cliStatus } from './cli-status.ts';
import { CliCard } from './CliCard.tsx';
import {
  useCopyCommand,
  useInstallOs,
  useOpenLoginDoc,
  useProviderDetection,
} from './FirstBoot.hooks.ts';
import { NextStep } from './NextStep.tsx';

export interface FirstBootProps {
  readonly client: SidecarClient;
  /** Go on to the next screen; offered once the CLI can run prompts. */
  readonly onContinue: () => void;
  /** Opens Settings at the CLI path; the missing state links to it when given. */
  readonly onSetPath?: () => void;
  /** The provider first boot checks. */
  readonly providerId?: string;
}

/** The line beside the actions: what the primary action leads to, not a repeat of the card. */
const SUMMARIES: Record<CliStatus, string> = {
  missing: 'Continue unlocks once the CLI is installed.',
  outdated: 'Continue unlocks once the CLI is up to date.',
  'signed-out': 'Continue unlocks once the CLI is signed in.',
  'login-unknown': 'You can continue now. Sign-in is checked again when you run a prompt.',
  ready: 'The Claude CLI is ready. Next, a few setup choices.',
};

/**
 * First boot: can this computer run prompts? It checks the Claude CLI, shows its state with the
 * next step, and offers one primary action: Check again until the CLI is usable, then Continue.
 */
export function FirstBoot({
  client,
  onContinue,
  onSetPath,
  providerId = 'claude',
}: FirstBootProps) {
  const { state, retry } = useProviderDetection(client);
  const [os, setOs] = useInstallOs();
  const copy = useCopyCommand();
  const openLoginDoc = useOpenLoginDoc();
  const detection =
    state.status === 'ready'
      ? state.providers.find((provider) => provider.providerId === providerId)
      : undefined;
  const status = state.status === 'ready' ? cliStatus(detection) : null;
  const ready = status !== null && canContinue(status);
  const checking = state.status === 'loading';

  const nextStep =
    status === null || status === 'ready' ? null : (
      <NextStep
        status={status}
        version={detection?.version}
        os={os}
        onOsChange={setOs}
        onCopy={copy}
        onOpenLoginDoc={openLoginDoc}
        onSetPath={onSetPath}
      />
    );
  const card =
    state.status === 'failed' ? (
      <section
        role="alert"
        className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-5 shadow-panel"
      >
        <h2 className="text-md font-semibold text-ink">Frisket could not check this computer</h2>
        <p className="text-sm text-ink-2">
          Its background process did not answer. Check again; if it keeps failing, quit and reopen
          Frisket.
        </p>
      </section>
    ) : (
      <CliCard status={status} detection={detection}>
        {nextStep}
      </CliCard>
    );
  const summary =
    state.status === 'failed'
      ? 'Continue unlocks once Frisket can check the CLI.'
      : status === null
        ? 'Looking for the claude command and asking whether it is signed in.'
        : SUMMARIES[status];

  return (
    <div className="mx-auto flex w-full max-w-[45rem] flex-col gap-6 pt-8 sm:pt-12">
      <header className="flex flex-col gap-1.5">
        <h1 tabIndex={-1} className="text-lg font-semibold leading-tight text-ink outline-none">
          Setting up your table
        </h1>
        <p className="max-w-prose text-sm text-ink-2">
          I design through the Claude CLI on this computer. Everything stays on your machine, and
          there is no Frisket account to create.
        </p>
      </header>
      {card}
      <div className="flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3 shadow-panel">
        <p aria-live="polite" className="min-w-0 flex-1 basis-60 text-sm text-ink-2">
          {summary}
        </p>
        <div className="flex items-center gap-2">
          {ready ? (
            <>
              <Button variant="ghost" icon={<RotateCw />} busy={checking} onClick={retry}>
                Check again
              </Button>
              <Button variant="primary" onClick={onContinue}>
                Continue to setup
                <ArrowRight aria-hidden="true" />
              </Button>
            </>
          ) : (
            <Button variant="primary" icon={<RotateCw />} busy={checking} onClick={retry}>
              {checking ? 'Checking' : 'Check again'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
