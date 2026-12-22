// @vitest-environment happy-dom
import {
  DEFAULT_SETTINGS,
  type MethodName,
  type ProviderDetection,
  type Settings,
} from '@frisket/contracts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '../../components/index.ts';
import type { PickedGrant } from '../../lib/pick-grant.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { DETECTED } from '../first-boot/fixtures/claude-detections.ts';
import { SettingsView, type SettingsSectionId } from './SettingsView.tsx';

const { openUrl } = vi.hoisted(() => ({
  openUrl: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

/** The shell's native file dialog: each test queues what the next pick returns. */
const { pickGrant } = vi.hoisted(() => ({
  pickGrant: vi.fn<(kind: string) => Promise<PickedGrant | null>>(() => Promise.resolve(null)),
}));
vi.mock('../../lib/pick-grant.ts', () => ({ pickGrant }));

const CLI_GRANT = '0b9d3a52-6a3e-4f43-9a51-3f8e2b7c1d10';
const pickedCli = (path: string, grantId = CLI_GRANT): PickedGrant => ({
  grantId,
  path,
  expiresAt: '2026-12-04T10:05:00.000Z',
});

const ONBOARDED: Settings = { ...DEFAULT_SETTINGS, projectsFolder: '/Users/me/Frisket' };
const MODELS = [
  { id: 'sonnet', displayName: 'Sonnet', description: 'Balanced default', isDefault: true },
  { id: 'opus', displayName: 'Opus', description: 'Most capable', isDefault: false },
];

interface FakeOptions {
  readonly settings?: Settings;
  readonly detection?: ProviderDetection;
  /** Makes every settings.update fail with this message. */
  readonly failUpdate?: string;
  /** Holds a candidate test until this settles. */
  readonly holdTest?: Promise<void>;
  /** The path behind each grant, as the sidecar's grant store would hold it. */
  readonly grants?: Readonly<Record<string, string>>;
}

/** A sidecar that keeps settings in memory and records every call. */
function fakeSidecar({
  settings = ONBOARDED,
  detection = DETECTED.ready,
  failUpdate,
  holdTest = Promise.resolve(),
  grants = {},
}: FakeOptions) {
  let current = settings;
  const calls: { method: MethodName; params: unknown }[] = [];
  const transport: SidecarTransport = {
    name: 'fake',
    request: (method, params) => {
      calls.push({ method, params });
      switch (method) {
        case 'settings.get':
          return Promise.resolve({ settings: current, recovery: null });
        case 'settings.update': {
          if (failUpdate !== undefined) return Promise.reject(new Error(failUpdate));
          const { claudePath, ...rest } = params as Partial<Settings> & {
            claudePath?: { grantId: string } | null;
          };
          current = {
            ...current,
            ...rest,
            ...(claudePath === undefined
              ? {}
              : { claudePath: claudePath === null ? null : (grants[claudePath.grantId] ?? null) }),
          };
          return Promise.resolve({ settings: current });
        }
        case 'providers.list':
          return Promise.resolve({
            providers: [
              {
                providerId: 'claude',
                displayName: 'Claude Code',
                capabilities: {
                  streaming: true,
                  interrupt: true,
                  resume: true,
                  fileEdits: true,
                  costReporting: true,
                  images: false,
                  permissions: true,
                  switchModel: true,
                },
              },
            ],
          });
        case 'providers.models':
          return Promise.resolve({ models: MODELS });
        case 'providers.detect': {
          const grantId = (params as { candidateGrantId?: string }).candidateGrantId;
          const candidate = grantId === undefined ? undefined : grants[grantId];
          const answered = candidate === undefined ? Promise.resolve() : holdTest;
          return answered.then(() => ({
            providers: [
              candidate === undefined
                ? detection
                : candidate.startsWith('/')
                  ? { ...DETECTED.ready, executablePath: candidate }
                  : { ...DETECTED.ready, pathOverrideIssue: 'not-absolute' },
            ],
          }));
        }
        default:
          return Promise.reject(new Error(`unexpected ${method}`));
      }
    },
  };
  return {
    client: new SidecarClient(transport),
    calls,
    updates: () =>
      calls.filter((call) => call.method === 'settings.update').map((call) => call.params),
    current: () => current,
  };
}

const SECTION_TITLES = { agent: 'Agent', appearance: 'Appearance', setup: 'Setup' } as const;

async function setup(
  options: FakeOptions = {},
  section: SettingsSectionId = 'agent',
  onRunSetupAgain?: () => void,
) {
  const sidecar = fakeSidecar(options);
  render(
    <ToastProvider>
      <SettingsView
        client={sidecar.client}
        section={section}
        {...(onRunSetupAgain === undefined ? {} : { onRunSetupAgain })}
      />
    </ToastProvider>,
  );
  await screen.findByRole('heading', { level: 2, name: SECTION_TITLES[section] });
  return { ...sidecar, user: userEvent.setup() };
}

describe('the agent section', () => {
  it('names every control for screen readers', async () => {
    await setup();
    const provider = screen.getByRole('group', { name: 'Provider' });
    const claude = await within(provider).findByRole('radio', { name: 'Claude Code' });
    expect(claude).toHaveProperty('checked', true);
    expect(claude.getAttribute('aria-describedby')).toBe('provider-claude-status');
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveProperty('value', '');
    const modes = screen.getByRole('group', { name: 'When to ask you' });
    expect(
      within(modes)
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('value')),
    ).toEqual(['always-ask', 'ask-before-shell', 'trust-project', 'dont-ask']);
    expect(
      screen
        .getByRole('switch', { name: 'Allow an API key from the environment' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    expect(screen.getByText('Found on PATH')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Choose the CLI' })).toBeDefined();
    expect(screen.queryByRole('textbox', { name: /Claude CLI/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Re-check' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('complementary', { name: 'Claude CLI status' }).textContent).toContain(
      'Ready',
    );
  });

  it('does not promise that every change saves itself, since the Claude path has a Save', async () => {
    await setup();
    expect(
      screen.getByText(
        'Changes save as you make them, except the Claude path, which has its own Save',
      ).textContent,
    ).toContain('own Save');
  });

  it('saves the model as it changes, by keyboard, and says so', async () => {
    const { user, updates } = await setup();
    const model = await screen.findByRole('combobox', { name: 'Model' });
    await waitFor(() => {
      expect(model).toHaveProperty('disabled', false);
    });
    await user.selectOptions(model, 'opus');
    await waitFor(() => {
      expect(updates()).toEqual([{ defaultModel: 'opus' }]);
    });
    expect((await screen.findByText('Saved')).closest('[role="status"]')).not.toBeNull();
    await user.selectOptions(model, '');
    await waitFor(() => {
      expect(updates().at(-1)).toEqual({ defaultModel: null });
    });
  });

  it('moves between permission modes with the arrow keys and saves each', async () => {
    const { user, updates } = await setup();
    const current = screen.getByRole('radio', { name: /Ask before commands/ });
    current.focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() => {
      expect(updates()).toEqual([{ permissionMode: 'trust-project' }]);
    });
    expect(screen.getByRole('radio', { name: /Trust this project/ })).toHaveProperty(
      'checked',
      true,
    );
  });

  it("saves Don't ask only after its warning is confirmed", async () => {
    const { user, updates } = await setup();
    await user.click(screen.getByRole('radio', { name: /Don't ask/ }));
    const dialog = await screen.findByRole('dialog', { name: "Turn on Don't ask?" });
    expect(dialog.textContent).toContain('outside the project folder');
    // Cancel is focused first, so Enter never turns it on by accident.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(updates()).toEqual([]);
    expect(screen.getByRole('radio', { name: /Ask before commands/ })).toHaveProperty(
      'checked',
      true,
    );
    await user.click(screen.getByRole('radio', { name: /Don't ask/ }));
    await user.click(await screen.findByRole('button', { name: "Turn on Don't ask" }));
    await waitFor(() => {
      expect(updates()).toEqual([{ permissionMode: 'dont-ask' }]);
    });
  });

  it('defaults to propose first, explains both proposal modes inline and saves Apply directly', async () => {
    const { user, updates } = await setup();
    const proposeFirst = screen.getByRole('radio', { name: /Propose first/ });
    expect(proposeFirst).toHaveProperty('checked', true);
    // The explanation is the radio's description, on screen, not a tooltip.
    expect(proposeFirst.getAttribute('aria-describedby')).toBe(
      'proposal-mode-propose-first-description',
    );
    expect(screen.getByText(/nothing is committed until you apply it/)).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: /Apply directly/ }));
    await waitFor(() => {
      expect(updates()).toEqual([{ proposalMode: 'apply-directly' }]);
    });
  });

  it('toggles the API key opt-in with the keyboard; it starts off and says what it costs', async () => {
    const { user, updates } = await setup();
    const toggle = screen.getByRole('switch', { name: 'Allow an API key from the environment' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/billed to that Anthropic API account/).textContent).toMatch(
      /instead of your Claude plan/,
    );
    expect(screen.getByText(/FRISKET_ALLOW_API_KEY was set/).textContent).toMatch(
      /cannot tell from here/,
    );
    toggle.focus();
    await user.keyboard(' ');
    await waitFor(() => {
      expect(updates()).toEqual([{ allowApiKey: true }]);
    });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('opens the native picker and tests the pick by its grant, without saving it', async () => {
    const { user, updates, calls } = await setup({
      grants: { [CLI_GRANT]: '/opt/claude/claude' },
    });
    pickGrant.mockResolvedValueOnce(pickedCli('/opt/claude/claude'));
    await user.click(screen.getByRole('button', { name: 'Choose the CLI' }));
    expect(pickGrant).toHaveBeenLastCalledWith('claude-cli');
    expect((await screen.findByText(/Works: claude version 2\.1\.4 answered/)).textContent).toBe(
      'Works: claude version 2.1.4 answered.',
    );
    expect(screen.getByText('/opt/claude/claude')).toBeDefined();
    const detects = calls.filter((call) => call.method === 'providers.detect');
    expect(detects.at(-1)?.params).toEqual({ providerId: 'claude', candidateGrantId: CLI_GRANT });
    expect(JSON.stringify(calls)).not.toContain('candidatePath');
    expect(updates()).toEqual([]);
  });

  it('saves the picked CLI by its grant and checks the CLI again', async () => {
    const { user, updates, calls, current } = await setup({
      grants: { [CLI_GRANT]: '/opt/claude/claude' },
    });
    pickGrant.mockResolvedValueOnce(pickedCli('/opt/claude/claude'));
    await user.click(screen.getByRole('button', { name: 'Choose the CLI' }));
    await screen.findByText(/Works: claude/);
    const detectsBefore = calls.filter((call) => call.method === 'providers.detect').length;
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(updates()).toEqual([{ claudePath: { grantId: CLI_GRANT } }]);
    });
    expect(current().claudePath).toBe('/opt/claude/claude');
    await waitFor(() => {
      expect(calls.filter((call) => call.method === 'providers.detect').length).toBeGreaterThan(
        detectsBefore,
      );
    });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('keeps the earlier pick when the dialog is cancelled', async () => {
    const { user } = await setup({ grants: { [CLI_GRANT]: '/opt/claude/claude' } });
    pickGrant.mockResolvedValueOnce(pickedCli('/opt/claude/claude'));
    await user.click(screen.getByRole('button', { name: 'Choose the CLI' }));
    await screen.findByText(/Works: claude/);
    pickGrant.mockResolvedValueOnce(null);
    await user.click(screen.getByRole('button', { name: 'Choose another' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDefined();
    expect(screen.getByText('/opt/claude/claude')).toBeDefined();
  });

  it('says why when the picker cannot open', async () => {
    const { user } = await setup();
    pickGrant.mockRejectedValueOnce(new Error('Choosing a file needs the desktop app.'));
    await user.click(screen.getByRole('button', { name: 'Choose the CLI' }));
    expect(await screen.findByText('Choosing a file needs the desktop app.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('keeps Test again enabled and focused while the test runs, and says it is testing', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = await setup({
      holdTest: held,
      grants: { [CLI_GRANT]: '/opt/claude/claude' },
    });
    pickGrant.mockResolvedValueOnce(pickedCli('/opt/claude/claude'));
    await user.click(screen.getByRole('button', { name: 'Choose the CLI' }));
    expect(await screen.findByText('Testing the file')).toBeDefined();
    const again = screen.getByRole('button', { name: 'Test again' });
    await user.click(again);
    expect(again).toHaveProperty('disabled', false);
    expect(document.activeElement).toBe(again);
    release();
    await screen.findByText(/Works: claude/);
  });

  it('a bad saved path shows why, and that the old one keeps working', async () => {
    await setup({
      settings: { ...ONBOARDED, claudePath: '/opt/claude/bin' },
      detection: { ...DETECTED.ready, pathOverrideIssue: 'not-a-file' },
    });
    const choose = screen.getByRole('button', { name: 'Choose another' });
    await waitFor(() => {
      expect((choose.getAttribute('aria-describedby') ?? '').split(' ')).toHaveLength(2);
    });
    const describedBy = choose.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy.split(' ')[0] ?? '')?.textContent).toBe(
      '/opt/claude/bin',
    );
    const error = document.getElementById(describedBy.split(' ').at(-1) ?? '');
    expect(error?.textContent).toBe(
      'That path is a folder, not the claude program. Frisket keeps using /usr/local/bin/claude.',
    );
    expect(screen.getByRole('button', { name: 'Use PATH' })).toHaveProperty('disabled', false);
  });

  it('says when a save fails', async () => {
    const { user } = await setup({ failUpdate: 'the settings file is blocked' });
    await user.click(screen.getByRole('radio', { name: /Trust this project/ }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Not saved: the settings file is blocked',
    );
  });

  it('links to the login page through the opener', async () => {
    const { user } = await setup();
    await user.click(screen.getByRole('button', { name: /How Frisket uses your Claude login/ }));
    expect(openUrl).toHaveBeenCalledWith(
      'https://github.com/noctcore/frisket/blob/main/docs/claude-login.md',
    );
  });
});

describe('the CLI status beside it', () => {
  it('Re-check asks again and keeps the focus', async () => {
    const { user, calls } = await setup();
    const recheck = screen.getByRole('button', { name: 'Re-check' });
    const before = calls.filter((call) => call.method === 'providers.detect').length;
    await user.click(recheck);
    await waitFor(() => {
      expect(calls.filter((call) => call.method === 'providers.detect').length).toBe(before + 1);
    });
    expect(document.activeElement).toBe(recheck);
  });
});

describe('the appearance section', () => {
  it('saves the theme from a radio group the arrow keys move through', async () => {
    const { user, updates } = await setup({}, 'appearance');
    const theme = screen.getByRole('radiogroup', { name: 'Theme' });
    within(theme).getByRole('radio', { name: 'System' }).focus();
    await user.keyboard('{ArrowRight}');
    await waitFor(() => {
      expect(updates()).toEqual([{ theme: 'light' }]);
    });
    expect(within(theme).getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });
});

describe('the setup section', () => {
  it('shows the projects folder and starts onboarding again from the first step', async () => {
    const onRunSetupAgain = vi.fn();
    const { user, updates, current } = await setup(
      { settings: { ...ONBOARDED, onboarded: true, onboardingStep: 'figma' } },
      'setup',
      onRunSetupAgain,
    );
    expect(screen.getByText('/Users/me/Frisket')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Run setup again' }));
    await waitFor(() => {
      expect(onRunSetupAgain).toHaveBeenCalledTimes(1);
    });
    expect(updates()).toEqual([{ onboarded: false, onboardingStep: 'check-mac' }]);
    expect(current()).toMatchObject({ onboarded: false, onboardingStep: 'check-mac' });
  });

  it('stays here when the reset could not be saved', async () => {
    const onRunSetupAgain = vi.fn();
    const { user } = await setup({ failUpdate: 'disk full' }, 'setup', onRunSetupAgain);
    await user.click(screen.getByRole('button', { name: 'Run setup again' }));
    await screen.findByText(/disk full/);
    expect(onRunSetupAgain).not.toHaveBeenCalled();
  });
});
