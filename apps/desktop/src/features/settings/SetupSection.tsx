import { Wand } from 'lucide-react';

import { Button } from '../../components/index.ts';
import type { SaveState } from './Settings.hooks.ts';
import { SettingsGroup, SettingsSection } from './SettingsSection.tsx';

export interface SetupSectionProps {
  readonly projectsFolder: string | null;
  readonly saveState: SaveState;
  /** Marks onboarding as not done and starts it from the first step. */
  readonly onRunAgain: () => void;
}

/** Setup: the folder onboarding chose, and a way to walk through onboarding again. */
export function SetupSection({ projectsFolder, saveState, onRunAgain }: SetupSectionProps) {
  return (
    <SettingsSection
      id="setup"
      title="Setup"
      saveState={saveState}
      description="The first-run steps: checking this computer and choosing where projects go."
    >
      <SettingsGroup
        title="Run setup again"
        description="Starts from the first step. Your projects and settings stay as they are."
      >
        <p className="text-sm text-ink-2">
          Projects folder:{' '}
          <span className="mono break-all text-ink">{projectsFolder ?? 'not chosen yet'}</span>
        </p>
        <div>
          <Button icon={<Wand />} onClick={onRunAgain}>
            Run setup again
          </Button>
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}
