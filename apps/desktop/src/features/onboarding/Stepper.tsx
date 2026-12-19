import type { OnboardingStep } from '@frisket/contracts';
import { Check } from 'lucide-react';

import { cx } from '../../components/cx.ts';
import { STEP_COUNT, STEPS, type StepInfo, stepIndex } from './steps.ts';

export interface StepperProps {
  readonly current: OnboardingStep;
}

function StepItem({
  step,
  isCurrent,
  done,
}: {
  readonly step: StepInfo;
  readonly isCurrent: boolean;
  readonly done: boolean;
}) {
  const index = stepIndex(step.id);
  return (
    <li
      aria-current={isCurrent ? 'step' : undefined}
      className={cx(
        'flex items-start gap-3 rounded-node px-3 py-2.5',
        isCurrent && 'bg-surface-2 forced-colors:outline forced-colors:outline-1',
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          'mt-0.5 grid size-6 shrink-0 place-items-center rounded-pill border text-sm font-medium',
          isCurrent && 'border-transparent bg-accent text-accent-ink',
          done && 'border-transparent bg-pass-soft text-pass',
          !isCurrent && !done && 'border-ctl text-ink-2',
        )}
      >
        {done ? <Check className="size-3.5" strokeWidth={2.5} /> : index + 1}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium text-ink">
          {step.title}
          {done ? <span className="sr-only"> (done)</span> : null}
        </span>
        <span className="text-sm text-ink-2">
          {step.built ? null : 'Coming later. '}
          <span className={cx(!isCurrent && 'max-lg:hidden')}>{step.summary}</span>
        </span>
      </span>
    </li>
  );
}

/**
 * The five steps, always all visible. Magenta marks only the current one; finished steps show a
 * check, and steps that arrive later say so in words. The list is not interactive: the buttons
 * under the step move through it, so the keyboard order is the reading order.
 */
export function Stepper({ current }: StepperProps) {
  const at = stepIndex(current);
  const items = STEPS.map((step, index) => (
    <StepItem key={step.id} step={step} isCurrent={index === at} done={index < at} />
  ));
  return (
    <aside
      aria-label="Setup steps"
      className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4 shadow-panel"
    >
      <header className="flex flex-col gap-0.5 px-1">
        <p className="text-sm text-ink-2">
          Setup, step {at + 1} of {STEP_COUNT}
        </p>
        <p className="text-md font-semibold text-ink">Make Frisket yours</p>
      </header>
      <ol className="flex flex-col gap-1">{items}</ol>
      <p className="px-1 text-sm text-ink-2">Everything here can be changed later in Settings.</p>
    </aside>
  );
}
