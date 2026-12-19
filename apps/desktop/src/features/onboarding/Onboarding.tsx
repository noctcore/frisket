import type { Settings } from '@frisket/contracts';
import { ArrowLeft, ArrowRight, RotateCw } from 'lucide-react';

import { Button, ProgressBar } from '../../components/index.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useSettings } from '../../lib/use-settings.ts';
import { canContinue, cliStatus } from '../first-boot/cli-status.ts';
import { CliCard } from '../first-boot/CliCard.tsx';
import { NextStep } from '../first-boot/NextStep.tsx';
import { useOnboardingFlow } from './Onboarding.hooks.ts';
import { ProjectsFolderBody, StepHeading } from './StepBody.tsx';
import { adjacentStep, STEP_COUNT, stepIndex, stepInfo } from './steps.ts';
import { Stepper } from './Stepper.tsx';
import { ToolRows } from './ToolRows.tsx';

export interface OnboardingProps {
  readonly client: SidecarClient;
  /** Onboarding is finished and saved: go on to home. */
  readonly onFinish: () => void;
  /** Opens Settings at the CLI path, for a claude installed where Frisket does not look. */
  readonly onSetPath?: () => void;
}

/**
 * Onboarding: five steps, the first two built. The step the person is on is saved in the settings
 * as they move, so a relaunch resumes there; finishing saves `onboarded`. Later steps can be
 * skipped, and Finish setup is offered from the first of them, so two steps are enough to land on
 * home. Every control is a native button in reading order, so the keyboard alone completes it.
 */
export function Onboarding({ client, onFinish, onSetPath }: OnboardingProps) {
  const { state, update, reload } = useSettings(client);
  if (state.status === 'idle' || state.status === 'loading') {
    return (
      <div className="mx-auto w-full max-w-[45rem] pt-12">
        <ProgressBar label="Loading your settings" />
      </div>
    );
  }
  if (state.status === 'failed') {
    return (
      <div className="mx-auto flex w-full max-w-[45rem] flex-col items-start gap-3 pt-12">
        <p role="alert" className="text-sm text-ink">
          Your settings could not be loaded: <span className="mono">{state.message}</span>
        </p>
        <Button icon={<RotateCw />} onClick={reload}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <OnboardingSteps
      client={client}
      settings={state.settings}
      update={update}
      onFinish={onFinish}
      onSetPath={onSetPath}
    />
  );
}

interface OnboardingStepsProps {
  readonly client: SidecarClient;
  readonly settings: Settings;
  readonly update: ReturnType<typeof useSettings>['update'];
  readonly onFinish: () => void;
  readonly onSetPath: (() => void) | undefined;
}

function OnboardingSteps({ client, settings, update, onFinish, onSetPath }: OnboardingStepsProps) {
  const {
    step,
    goTo,
    headingRef,
    detection,
    toolchain,
    os,
    setOs,
    copy,
    openLoginDoc,
    folder,
    folderCheck,
    finish,
    finishSetup,
    recheck,
  } = useOnboardingFlow({ client, settings, update, onFinish });

  const info = stepInfo(step);
  const next = adjacentStep(step, 1);
  const back = adjacentStep(step, -1);

  const providerId = settings.defaultProviderId;
  const providers = detection.state.status === 'ready' ? detection.state.providers : undefined;
  const cli = providers?.find((provider) => provider.providerId === providerId);
  const cliState = detection.state.status === 'ready' ? cliStatus(cli) : null;
  const checking = detection.state.status === 'loading' || toolchain.state.status === 'loading';
  const folderSaved = settings.projectsFolder;
  const folderBusy = folder.state.status === 'picking' || folder.state.status === 'saving';

  let body;
  let continueNote: string | null = null;
  let canGoOn = true;
  if (step === 'check-mac') {
    canGoOn = cliState !== null && canContinue(cliState);
    continueNote = canGoOn ? null : 'Continue unlocks once the Claude CLI is ready.';
    body = (
      <>
        <StepHeading title="Check this computer" headingRef={headingRef}>
          I design through the Claude CLI on this computer. Everything stays on your machine, and
          there is no Frisket account to create.
        </StepHeading>
        {detection.state.status === 'failed' ? (
          <p role="alert" className="text-sm text-ink">
            Frisket could not check the Claude CLI. Check again; if it keeps failing, quit and
            reopen Frisket.
          </p>
        ) : (
          <CliCard status={cliState} detection={cli}>
            {cliState === null || cliState === 'ready' ? null : (
              <NextStep
                status={cliState}
                version={cli?.version}
                os={os}
                onOsChange={setOs}
                onCopy={copy}
                onOpenLoginDoc={openLoginDoc}
                onSetPath={onSetPath}
              />
            )}
          </CliCard>
        )}
        <ToolRows state={toolchain.state} os={os} onOsChange={setOs} onCopy={copy} />
      </>
    );
  } else if (step === 'projects-folder') {
    canGoOn = folderSaved !== null && folderCheck.status === 'ok' && !folderBusy;
    continueNote = null;
    body = (
      <>
        <StepHeading title="Choose your projects folder" headingRef={headingRef}>
          New projects are created inside this folder. You can change it later in Settings.
        </StepHeading>
        <section
          aria-label="Projects folder"
          className="rounded-panel border border-line bg-surface p-5 shadow-panel"
        >
          <ProjectsFolderBody
            saved={folderSaved}
            pick={folder.state}
            check={folderCheck}
            os={os}
            onChoose={() => {
              void folder.choose();
            }}
          />
        </section>
      </>
    );
  } else {
    body = (
      <>
        <StepHeading title={info.title} headingRef={headingRef}>
          {info.summary}. This step arrives in a later version of Frisket, so there is nothing to
          set up yet.
        </StepHeading>
        <section className="rounded-panel border border-line bg-surface p-5 shadow-panel">
          <p className="max-w-prose text-sm text-ink">
            Coming later. You can finish setup now; when this step is ready, Settings will offer it.
          </p>
        </section>
      </>
    );
  }

  const later = !info.built;
  return (
    <div className="mx-auto grid w-full max-w-[64rem] items-start grid-cols-[minmax(0,1fr)] gap-4 pt-8 sm:pt-12 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <Stepper current={step} />
      <div className="flex min-w-0 flex-col gap-4">
        <p role="status" className="sr-only">
          Step {stepIndex(step) + 1} of {STEP_COUNT}: {info.title}
        </p>
        {body}
        <div className="flex flex-wrap items-center gap-3 rounded-panel border border-line bg-surface px-4 py-3 shadow-panel">
          <div className="min-w-0 flex-1 basis-60">
            {finish.status === 'failed' ? (
              <p role="alert" className="text-sm font-medium text-fail">
                Could not save your setup: {finish.message}
              </p>
            ) : continueNote === null ? null : (
              <p aria-live="polite" className="text-sm text-ink-2">
                {continueNote}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {back === null ? null : (
              <Button
                variant="ghost"
                icon={<ArrowLeft />}
                onClick={() => {
                  goTo(back);
                }}
              >
                Back
              </Button>
            )}
            {step === 'check-mac' ? (
              <Button variant="ghost" icon={<RotateCw />} busy={checking} onClick={recheck}>
                {checking ? 'Checking' : 'Check again'}
              </Button>
            ) : null}
            {later && next !== null ? (
              <Button
                variant="ghost"
                onClick={() => {
                  goTo(next);
                }}
              >
                Skip this step
              </Button>
            ) : null}
            {later ? (
              <Button
                variant="primary"
                busy={finish.status === 'saving'}
                onClick={() => {
                  void finishSetup();
                }}
              >
                Finish setup
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={!canGoOn}
                onClick={() => {
                  if (next !== null) goTo(next);
                }}
              >
                Continue
                <ArrowRight aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
