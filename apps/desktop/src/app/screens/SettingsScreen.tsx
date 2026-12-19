import { Link, useNavigate, useRouteContext } from '@tanstack/react-router';
import { Palette, SquareTerminal, Wand } from 'lucide-react';
import type { ReactNode } from 'react';

import { SettingsView, type SettingsSectionId } from '../../features/settings/SettingsView.tsx';

const SECTIONS: readonly {
  id: SettingsSectionId;
  label: string;
  summary: string;
  icon: ReactNode;
}[] = [
  { id: 'agent', label: 'Agent', summary: 'Claude Code runs prompts', icon: <SquareTerminal /> },
  { id: 'appearance', label: 'Appearance', summary: 'Theme', icon: <Palette /> },
  { id: 'setup', label: 'Setup', summary: 'Projects folder, first run', icon: <Wand /> },
];

export const SETTINGS_SECTIONS: readonly SettingsSectionId[] = SECTIONS.map(({ id }) => id);

export interface SettingsScreenProps {
  readonly section: SettingsSectionId;
}

/** Settings: the section list, the open section, and the live CLI status beside it. */
export function SettingsScreen({ section }: SettingsScreenProps) {
  const { client } = useRouteContext({ from: '__root__' });
  const navigate = useNavigate();
  const links = SECTIONS.map(({ id, label, summary, icon }) => (
    <li key={id}>
      <Link
        to="/settings"
        search={{ section: id }}
        aria-current={id === section ? 'page' : undefined}
        className="focus-ring flex items-start gap-3 rounded-node px-3 py-2.5 text-ink-2 hover:bg-surface-2 hover:text-ink aria-[current=page]:bg-surface-2 aria-[current=page]:text-ink forced-colors:aria-[current=page]:outline forced-colors:aria-[current=page]:outline-1 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0"
      >
        <span aria-hidden="true">{icon}</span>
        <span className="flex flex-col">
          <span className="text-sm font-medium text-ink">{label}</span>
          <span className="text-sm text-ink-2">{summary}</span>
        </span>
      </Link>
    </li>
  ));
  return (
    <div className="grid items-start gap-3 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_20rem]">
      <div className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-3 shadow-panel">
        <h1 tabIndex={-1} className="px-3 pt-1 text-lg font-semibold text-ink outline-none">
          Settings
        </h1>
        <nav aria-label="Settings sections">
          <ul className="flex flex-col gap-0.5">{links}</ul>
        </nav>
      </div>
      <SettingsView
        client={client}
        section={section}
        onRunSetupAgain={() => {
          void navigate({ to: '/onboarding' });
        }}
      />
    </div>
  );
}
