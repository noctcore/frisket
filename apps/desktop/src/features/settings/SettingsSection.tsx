import type { ReactNode } from 'react';

import { SaveStatus } from './SaveStatus.tsx';
import type { SaveState } from './Settings.hooks.ts';

export interface SettingsSectionProps {
  readonly id: string;
  readonly title: string;
  readonly description: ReactNode;
  readonly saveState: SaveState;
  /** What the save status says before anything was saved. */
  readonly idleStatus?: string;
  readonly children: ReactNode;
}

/** One settings section: its title, what it is for, where saves stand, then its groups. */
export function SettingsSection({
  id,
  title,
  description,
  saveState,
  idleStatus,
  children,
}: SettingsSectionProps) {
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-panel border border-line bg-surface shadow-panel"
    >
      <header className="flex flex-col gap-1 border-b border-line px-6 py-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2 id={`${id}-title`} className="text-lg font-semibold text-ink">
            {title}
          </h2>
          <SaveStatus
            state={saveState}
            {...(idleStatus === undefined ? {} : { idle: idleStatus })}
          />
        </div>
        <p className="max-w-prose text-sm text-ink-2">{description}</p>
      </header>
      <div className="flex flex-col divide-y divide-line px-6">{children}</div>
    </section>
  );
}

export interface SettingsGroupProps {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
}

/** A titled group inside a section. */
export function SettingsGroup({ title, description, children }: SettingsGroupProps) {
  return (
    <div className="flex flex-col gap-3 py-5">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-md font-semibold text-ink">{title}</h3>
        {description === undefined ? null : (
          <p className="max-w-prose text-sm text-ink-2">{description}</p>
        )}
      </div>
      {children}
    </div>
  );
}
