import type { ProviderDetection } from '@frisket/contracts';

export interface ProviderRowProps {
  readonly detection: ProviderDetection;
}

interface Check {
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
}

function checksFor(detection: ProviderDetection): Check[] {
  return [
    {
      label: 'CLI found',
      ok: detection.installed,
      detail: detection.executablePath ?? 'Not found on PATH',
    },
    {
      label: 'Version',
      ok: detection.version !== undefined,
      detail: detection.version ?? 'Unknown',
    },
    {
      label: 'Signed in',
      ok: detection.auth === 'logged-in',
      detail:
        detection.auth === 'logged-in'
          ? `Yes${detection.authMethod === undefined ? '' : `, ${detection.authMethod}`}`
          : detection.auth === 'logged-out'
            ? 'No'
            : 'Could not tell',
    },
  ];
}

export function ProviderRow({ detection }: ProviderRowProps) {
  const checkRows = checksFor(detection).map((check) => (
    <div key={check.label} className="contents">
      <dt className="text-ink-2">{check.label}</dt>
      <dd className={check.ok ? 'font-medium text-pass' : 'font-medium text-fail'}>
        <span aria-hidden="true">{check.ok ? '✓ ' : '✕ '}</span>
        {check.ok ? 'Pass' : 'Fail'}
      </dd>
      <dd className="truncate font-mono text-xs text-ink-3" title={check.detail}>
        {check.detail}
      </dd>
    </div>
  ));
  const problems = detection.problems.map((problem) => <li key={problem}>{problem}</li>);
  return (
    <li className="rounded-node border border-line bg-surface p-4">
      <h2 className="text-md font-semibold text-ink">{detection.displayName}</h2>
      <dl className="mt-3 grid grid-cols-[auto_auto_1fr] items-baseline gap-x-3 gap-y-2 text-sm">
        {checkRows}
      </dl>
      {problems.length > 0 ? (
        <ul className="mt-3 space-y-1 rounded-ctl bg-fail-soft p-3 text-sm text-ink">{problems}</ul>
      ) : null}
    </li>
  );
}
