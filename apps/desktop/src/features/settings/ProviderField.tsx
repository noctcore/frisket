import type { ProviderDetection } from '@frisket/contracts';

import { cx } from '../../components/cx.ts';
import { cliStatus } from '../first-boot/cli-status.ts';
import type { ProvidersState } from './SettingsQueries.hooks.ts';

export interface ProviderFieldProps {
  readonly providers: ProvidersState;
  readonly value: string;
  readonly detection: ProviderDetection | undefined;
  readonly onChange: (providerId: string) => void;
}

const STATUS_TEXT = {
  missing: 'Not installed',
  outdated: 'Needs an update',
  'signed-out': 'Not signed in',
  'login-unknown': 'Login not confirmed',
  ready: 'Signed in',
} as const;

function statusLine(detection: ProviderDetection | undefined): string {
  if (detection === undefined) return 'Checking';
  const text = STATUS_TEXT[cliStatus(detection)];
  return detection.version === undefined ? text : `${text}, version ${detection.version}`;
}

/**
 * The CLI that runs prompts, listed from `providers.list` as native radios. Claude Code is the
 * only one this build ships, so the list has one entry until more providers land.
 */
export function ProviderField({ providers, value, detection, onChange }: ProviderFieldProps) {
  if (providers.status === 'failed') {
    return <p className="text-sm text-fail">Could not list the providers: {providers.message}</p>;
  }
  const list = providers.status === 'ready' ? providers.providers : [];
  const options = list.map((provider) => {
    const checked = provider.providerId === value;
    return (
      <label
        key={provider.providerId}
        className={cx(
          'flex cursor-pointer items-start gap-3 rounded-node border p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus',
          checked ? 'border-ink bg-surface-2' : 'border-line hover:border-ink-3',
        )}
      >
        <input
          type="radio"
          name="provider"
          value={provider.providerId}
          checked={checked}
          onChange={() => {
            onChange(provider.providerId);
          }}
          aria-labelledby={`provider-${provider.providerId}-name`}
          aria-describedby={`provider-${provider.providerId}-status`}
          className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]"
        />
        <span className="flex flex-col gap-0.5">
          <span
            id={`provider-${provider.providerId}-name`}
            className="text-sm font-medium text-ink"
          >
            {provider.displayName}
          </span>
          <span id={`provider-${provider.providerId}-status`} className="text-sm text-ink-2">
            {checked ? statusLine(detection) : 'Not checked'}
          </span>
        </span>
      </label>
    );
  });
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium text-ink">Provider</legend>
      {options}
    </fieldset>
  );
}
