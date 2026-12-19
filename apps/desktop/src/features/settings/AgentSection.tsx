import type { ProviderDetection, Settings, SettingsPatch } from '@frisket/contracts';
import { ExternalLink } from 'lucide-react';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { useOpenLoginDoc } from '../first-boot/FirstBoot.hooks.ts';
import { ApiKeyField } from './ApiKeyField.tsx';
import { ClaudePathField } from './ClaudePathField.tsx';
import { ModelField } from './ModelField.tsx';
import { PermissionModeField } from './PermissionModeField.tsx';
import { ProposalModeField } from './ProposalModeField.tsx';
import { ProviderField } from './ProviderField.tsx';
import { type SaveState, usePathTest } from './Settings.hooks.ts';
import { useModels, useProviders } from './SettingsQueries.hooks.ts';
import { SettingsGroup, SettingsSection } from './SettingsSection.tsx';

export interface AgentSectionProps {
  readonly client: SidecarClient;
  readonly settings: Settings;
  readonly detection: ProviderDetection | undefined;
  readonly saveState: SaveState;
  readonly save: (patch: SettingsPatch) => Promise<boolean>;
  /** Detects the CLI again, after its path changed. */
  readonly recheck: () => void;
}

/** The agent: which CLI runs prompts and with which model, what it may do, and where it lives. */
export function AgentSection({
  client,
  settings,
  detection,
  saveState,
  save,
  recheck,
}: AgentSectionProps) {
  const providerId = settings.defaultProviderId;
  const providers = useProviders(client);
  const models = useModels(client, providerId);
  const { pathTest, test } = usePathTest(client, providerId);
  const openLoginDoc = useOpenLoginDoc();
  return (
    <SettingsSection
      id="agent"
      title="Agent"
      saveState={saveState}
      idleStatus="Changes save as you make them, except the Claude path, which has its own Save"
      description={
        <>
          I run every prompt through the Claude CLI already signed in on this computer. Frisket
          keeps no login and no API key; your plan and its limits stay the CLI&apos;s own.{' '}
          <button
            type="button"
            onClick={openLoginDoc}
            className="focus-ring rounded-[2px] font-medium text-ink underline decoration-ink-3 underline-offset-2 hover:decoration-ink"
          >
            How Frisket uses your Claude login
            <ExternalLink aria-hidden="true" className="ml-1 inline size-3.5 align-[-2px]" />
            <span className="sr-only"> (opens in your browser)</span>
          </button>
        </>
      }
    >
      <SettingsGroup
        title="Runs your prompts"
        description="Claude Code is the only provider for now. Others will appear here as they are added."
      >
        <ProviderField
          providers={providers}
          value={providerId}
          detection={detection}
          onChange={(defaultProviderId) => {
            void save({ defaultProviderId });
          }}
        />
        <ModelField
          models={models}
          value={settings.defaultModel}
          onChange={(defaultModel) => {
            void save({ defaultModel });
          }}
        />
      </SettingsGroup>
      <SettingsGroup title="Permissions">
        <PermissionModeField
          value={settings.permissionMode}
          onChange={(permissionMode) => {
            void save({ permissionMode });
          }}
        />
      </SettingsGroup>
      <SettingsGroup title="Proposals">
        <ProposalModeField
          value={settings.proposalMode}
          onChange={(proposalMode) => {
            void save({ proposalMode });
          }}
        />
      </SettingsGroup>
      <SettingsGroup title="API key">
        <ApiKeyField
          checked={settings.allowApiKey}
          onChange={(allowApiKey) => {
            void save({ allowApiKey });
          }}
        />
      </SettingsGroup>
      <SettingsGroup
        title="Where the CLI lives"
        description="Only needed when claude is installed somewhere Frisket does not look."
      >
        <ClaudePathField
          key={settings.claudePath ?? ''}
          saved={settings.claudePath}
          detection={detection}
          pathTest={pathTest}
          onTest={test}
          onSave={async (claudePath) => {
            const saved = await save({ claudePath });
            if (saved) recheck();
            return saved;
          }}
        />
      </SettingsGroup>
    </SettingsSection>
  );
}
