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
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { DETECTED } from '../first-boot/fixtures/claude-detections.ts';
import { SettingsView, type SettingsSectionId } from './SettingsView.tsx';

const { openUrl } = vi.hoisted(() => ({
  openUrl: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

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
  /** Holds a candidate path test until this settles. */
  readonly holdTest?: Promise<void>;
}

/** A sidecar that keeps settings in memory and records every call. */
function fakeSidecar({
  settings = ONBOARDED,
  detection = DETECTED.ready,
  failUpdate,
  holdTest = Promise.resolve(),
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
          current = { ...current, ...(params as Partial<Settings>) };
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
                },
              },
            ],
          });
        case 'providers.models':
          return Promise.resolve({ models: MODELS });
        case 'providers.detect': {
          const candidate = (params as { candidatePath?: string }).candidatePath;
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

async function setup(options: FakeOptions = {}, section: SettingsSectionId = 'agent') {
  const sidecar = fakeSidecar(options);
  render(
    <ToastProvider>
      <SettingsView client={sidecar.client} section={section} />
    </ToastProvider>,
  );
  await screen.findByRole('heading', {
    level: 2,
    name: section === 'agent' ? 'Agent' : 'Appearance',
  });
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
    ).toEqual(['always-ask', 'ask-before-shell', 'trust-project']);
    expect(
      screen
        .getByRole('switch', { name: 'Allow an API key from the environment' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    expect(screen.getByRole('textbox', { name: 'Claude CLI path' })).toHaveProperty('value', '');
    expect(screen.getByRole('button', { name: 'Test' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Re-check' })).toHaveProperty('disabled', false);
    expect(screen.getByRole('complementary', { name: 'Claude CLI status' }).textContent).toContain(
      'Ready',
    );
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

  it('tests a typed path without saving it', async () => {
    const { user, updates, calls } = await setup();
    await user.type(screen.getByRole('textbox', { name: 'Claude CLI path' }), '/opt/claude/claude');
    const test = screen.getByRole('button', { name: 'Test' });
    await user.click(test);
    expect((await screen.findByText(/Works: claude version 2\.1\.4 answered/)).textContent).toBe(
      'Works: claude version 2.1.4 answered.',
    );
    expect(document.activeElement).toBe(test);
    expect(
      calls.some(
        (call) =>
          call.method === 'providers.detect' &&
          JSON.stringify(call.params).includes('/opt/claude/claude'),
      ),
    ).toBe(true);
    expect(updates()).toEqual([]);
  });

  it('after a passing Test the path says it is not saved and Save saves it', async () => {
    const { user, updates } = await setup();
    const field = screen.getByRole('textbox', { name: 'Claude CLI path' });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await user.type(field, '/opt/claude/claude');
    await user.click(screen.getByRole('button', { name: 'Test' }));
    await screen.findByText(/Works: claude/);
    const hint = document.getElementById(
      (field.getAttribute('aria-describedby') ?? '').split(' ')[0] ?? '',
    );
    expect(hint?.textContent).toBe(
      'Not saved yet. Press Save or Enter to use it; Test does not save.',
    );
    await user.tab();
    expect(updates()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(updates()).toEqual([{ claudePath: '/opt/claude/claude' }]);
    });
  });

  it('drops the Test result once the typed path changes', async () => {
    const { user } = await setup();
    const field = screen.getByRole('textbox', { name: 'Claude CLI path' });
    await user.type(field, '/opt/claude/claude');
    await user.click(screen.getByRole('button', { name: 'Test' }));
    await screen.findByText(/Works: claude/);
    await user.type(field, '2');
    expect(screen.queryByText(/Works: claude/)).toBeNull();
  });

  it('keeps Test enabled and focused while the test runs, and says it is testing', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = await setup({ holdTest: held });
    await user.type(screen.getByRole('textbox', { name: 'Claude CLI path' }), '/opt/claude/claude');
    const test = screen.getByRole('button', { name: 'Test' });
    await user.click(test);
    expect(await screen.findByText('Testing the path')).toBeDefined();
    expect(test).toHaveProperty('disabled', false);
    expect(document.activeElement).toBe(test);
    release();
    await screen.findByText(/Works: claude/);
  });

  it('saves the path on Enter and checks the CLI again', async () => {
    const { user, updates, calls } = await setup();
    const detectsBefore = calls.filter((call) => call.method === 'providers.detect').length;
    await user.type(
      screen.getByRole('textbox', { name: 'Claude CLI path' }),
      '/opt/claude/claude{Enter}',
    );
    await waitFor(() => {
      expect(updates()).toEqual([{ claudePath: '/opt/claude/claude' }]);
    });
    await waitFor(() => {
      expect(calls.filter((call) => call.method === 'providers.detect').length).toBeGreaterThan(
        detectsBefore,
      );
    });
  });

  it('a bad saved path shows why, and that the old one keeps working', async () => {
    await setup({
      settings: { ...ONBOARDED, claudePath: '/opt/claude/bin' },
      detection: { ...DETECTED.ready, pathOverrideIssue: 'not-a-file' },
    });
    const field = screen.getByRole('textbox', { name: 'Claude CLI path' });
    await waitFor(() => {
      expect(field.getAttribute('aria-invalid')).toBe('true');
    });
    const describedBy = field.getAttribute('aria-describedby') ?? '';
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
