import { RotateCw } from 'lucide-react';

import { Button, Panel, ProgressBar } from '../../components/index.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useSettings } from '../../lib/use-settings.ts';
import { useProviderDetection } from '../first-boot/FirstBoot.hooks.ts';
import { AgentSection } from './AgentSection.tsx';
import { AppearanceSection } from './AppearanceSection.tsx';
import { SetupSection } from './SetupSection.tsx';
import { DetectionPanel } from './DetectionPanel.tsx';
import { useAutosave } from './Settings.hooks.ts';

export type SettingsSectionId = 'agent' | 'appearance' | 'setup';

export interface SettingsViewProps {
  readonly client: SidecarClient;
  readonly section: SettingsSectionId;
  /** Starts onboarding again, once the settings say it is not done. */
  readonly onRunSetupAgain?: () => void;
}

/**
 * The open settings section and, beside it, the live CLI detection. Every control saves through
 * `settings.update` as it changes; the section header says whether the last save went through.
 */
export function SettingsView({ client, section, onRunSetupAgain }: SettingsViewProps) {
  const { state, update, reload } = useSettings(client);
  const { saveState, save } = useAutosave(update);
  const { state: detectionState, retry } = useProviderDetection(client);
  if (state.status === 'idle' || state.status === 'loading') {
    return (
      <Panel>
        <ProgressBar label="Loading your settings" />
      </Panel>
    );
  }
  if (state.status === 'failed') {
    return (
      <Panel>
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-sm text-ink">
            Your settings could not be loaded: <span className="mono">{state.message}</span>
          </p>
          <Button icon={<RotateCw />} onClick={reload}>
            Try again
          </Button>
        </div>
      </Panel>
    );
  }
  const { settings, recovery } = state;
  const detection =
    detectionState.status === 'ready'
      ? detectionState.providers.find(
          (provider) => provider.providerId === settings.defaultProviderId,
        )
      : undefined;
  const recoveryNote =
    recovery === null ? null : (
      <p
        role="note"
        className="rounded-node border border-line bg-warn-soft px-4 py-3 text-sm text-ink"
      >
        Your settings file could not be read, so Frisket is using the defaults.
        {recovery.backupPath === null ? '' : ` The old file was kept as ${recovery.backupPath}.`}
      </p>
    );
  const content =
    section === 'setup' ? (
      <SetupSection
        projectsFolder={settings.projectsFolder}
        saveState={saveState}
        onRunAgain={() => {
          void save({ onboarded: false, onboardingStep: 'check-mac' }).then((saved) => {
            if (saved) onRunSetupAgain?.();
          });
        }}
      />
    ) : section === 'appearance' ? (
      <AppearanceSection
        theme={settings.theme}
        saveState={saveState}
        onThemeChange={(theme) => {
          void save({ theme });
        }}
      />
    ) : (
      <AgentSection
        client={client}
        settings={settings}
        detection={detection}
        saveState={saveState}
        save={save}
        recheck={retry}
      />
    );
  return (
    <>
      <div className="flex min-w-0 flex-col gap-3">
        {recoveryNote}
        {content}
      </div>
      <aside aria-label="Claude CLI status" className="flex flex-col gap-3">
        <DetectionPanel state={detectionState} detection={detection} onRecheck={retry} />
      </aside>
    </>
  );
}
