import type { Theme } from '@frisket/contracts';
import { Monitor, Moon, Sun } from 'lucide-react';

import { SegmentedControl } from '../../components/index.ts';
import type { SaveState } from './Settings.hooks.ts';
import { SettingsGroup, SettingsSection } from './SettingsSection.tsx';

const THEME_OPTIONS = [
  { value: 'system', label: 'System', icon: <Monitor /> },
  { value: 'light', label: 'Light', icon: <Sun /> },
  { value: 'dark', label: 'Dark', icon: <Moon /> },
] as const;

export interface AppearanceSectionProps {
  readonly theme: Theme;
  readonly saveState: SaveState;
  readonly onThemeChange: (theme: Theme) => void;
}

/** How Frisket looks. The theme applies to the whole window at once. */
export function AppearanceSection({ theme, saveState, onThemeChange }: AppearanceSectionProps) {
  return (
    <SettingsSection
      id="appearance"
      title="Appearance"
      saveState={saveState}
      description="How Frisket looks on this computer. Your projects' own themes are not affected."
    >
      <SettingsGroup
        title="Theme"
        description="System follows your computer's light or dark setting as it changes."
      >
        <div>
          <SegmentedControl
            label="Theme"
            options={THEME_OPTIONS}
            value={theme}
            onChange={onThemeChange}
          />
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}
