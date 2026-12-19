// @vitest-environment happy-dom
import {
  DEFAULT_SETTINGS,
  type MethodName,
  type ProviderDetection,
  type Settings,
  type ToolDetection,
} from '@frisket/contracts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '../../components/index.ts';
import type { PickedGrant } from '../../lib/pick-grant.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { DETECTED } from '../first-boot/fixtures/claude-detections.ts';
import { Onboarding } from './Onboarding.tsx';

const { openUrl } = vi.hoisted(() => ({
  openUrl: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

const { pickGrant } = vi.hoisted(() => ({
  pickGrant: vi.fn<(kind: string) => Promise<PickedGrant | null>>(() => Promise.resolve(null)),
}));
vi.mock('../../lib/pick-grant.ts', () => ({ pickGrant }));

const GRANT = '0b9d3a52-6a3e-4f43-9a51-3f8e2b7c1d10';
const grantFor = (path: string): PickedGrant => ({
  grantId: GRANT,
  path,
  expiresAt: '2026-12-19T10:05:00.000Z',
});

const ALL_TOOLS: ToolDetection[] = [
  { toolId: 'node', displayName: 'Node', installed: true, version: '22.1.0' },
  { toolId: 'bun', displayName: 'Bun', installed: true, version: '1.3.5' },
  { toolId: 'git', displayName: 'Git', installed: true, version: '2.45.1' },
];

interface FakeOptions {
  readonly settings?: Partial<Settings>;
  readonly detection?: ProviderDetection;
  readonly tools?: ToolDetection[];
  /** Refuses the projects folder with this message, as the sidecar's folder check would. */
  readonly refuseFolder?: string;
  /** Fails the re-check of the saved folder with this message, as the sidecar would. */
  readonly failCheck?: string;
  readonly failUpdate?: (patch: Record<string, unknown>) => string | null;
}

/** A sidecar whose settings live in memory: updates apply, grants resolve to the picked path. */
function fakeClient(options: FakeOptions = {}) {
  let settings: Settings = { ...DEFAULT_SETTINGS, ...options.settings };
  const updates: Record<string, unknown>[] = [];
  let checkFails = options.failCheck !== undefined;
  const methods: string[] = [];
  const transport: SidecarTransport = {
    name: 'test',
    request: (method: MethodName, params: unknown) => {
      methods.push(method);
      if (method === 'providers.detect') {
        return Promise.resolve({ providers: [options.detection ?? DETECTED.ready] });
      }
      if (method === 'toolchain.detect') {
        return Promise.resolve({ tools: options.tools ?? ALL_TOOLS });
      }
      if (method === 'projects.checkFolder') {
        return checkFails ? Promise.reject(new Error(options.failCheck)) : Promise.resolve({});
      }
      if (method === 'settings.get') return Promise.resolve({ settings, recovery: null });
      if (method === 'settings.update') {
        const patch = params as Record<string, unknown>;
        updates.push(patch);
        const failure = options.failUpdate?.(patch) ?? null;
        if (failure !== null) return Promise.reject(new Error(failure));
        if (patch.projectsFolder !== undefined && options.refuseFolder !== undefined) {
          return Promise.reject(new Error(options.refuseFolder));
        }
        // A saved folder is probed again by the sidecar, so a pick that lands mends the check.
        if (patch.projectsFolder !== undefined) checkFails = false;
        const { projectsFolder, ...rest } = patch;
        settings = {
          ...settings,
          ...(rest as Partial<Settings>),
          ...(projectsFolder === undefined ? {} : { projectsFolder: pendingPath }),
        };
        return Promise.resolve({ settings });
      }
      return Promise.reject(new Error(`unexpected ${method}`));
    },
  };
  return {
    client: new SidecarClient(transport),
    updates,
    calls: () => methods,
    current: () => settings,
  };
}

let pendingPath = '';
function choosing(path: string) {
  pendingPath = path;
  pickGrant.mockResolvedValueOnce(grantFor(path));
}

function setup(options: FakeOptions = {}) {
  const fake = fakeClient(options);
  const onFinish = vi.fn();
  render(
    <ToastProvider>
      <Onboarding client={fake.client} onFinish={onFinish} />
    </ToastProvider>,
  );
  return { ...fake, onFinish, user: userEvent.setup() };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });

/** The accent buttons on screen: there must be exactly one. */
function primaryActions(): HTMLElement[] {
  return screen
    .getAllByRole('button')
    .filter((candidate) => candidate.className.split(' ').includes('bg-accent'));
}

afterEach(() => {
  vi.restoreAllMocks();
  pickGrant.mockReset();
  pickGrant.mockResolvedValue(null);
});

describe('step 1, check this computer', () => {
  it('shows the CLI and the three tools with their versions', async () => {
    setup();
    await screen.findByRole('heading', { level: 1, name: 'Check this computer' });
    await screen.findByText('Found 22.1.0');
    expect(screen.getByText('Found 1.3.5')).toBeTruthy();
    expect(screen.getByText('Found 2.45.1')).toBeTruthy();
    await screen.findByText('Ready');
    expect(primaryActions()).toHaveLength(1);
    expect(button('Continue').hasAttribute('disabled')).toBe(false);
  });

  it('lists all five steps, marks the current one and says the last three come later', async () => {
    setup();
    const steps = await screen.findByRole('complementary', { name: 'Setup steps' });
    const items = within(steps).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[0]?.getAttribute('aria-current')).toBe('step');
    expect(items.filter((item) => item.hasAttribute('aria-current'))).toHaveLength(1);
    expect(within(steps).getAllByText(/^Coming later\./)).toHaveLength(3);
    expect(within(steps).getByText('Setup, step 1 of 5')).toBeTruthy();
  });

  it('shows the install command for a missing tool, with the system wording', async () => {
    setup({
      tools: ALL_TOOLS.map((tool) =>
        tool.toolId === 'git' ? { ...tool, installed: false } : tool,
      ),
    });
    await screen.findByText('Needed');
    const platform = vi.spyOn(navigator, 'platform', 'get');
    platform.mockReturnValue('MacIntel');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Windows' }));
    expect(screen.getByText('winget install --id Git.Git -e')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'macOS' }));
    expect(screen.getByText('xcode-select --install')).toBeTruthy();
    // A missing tool warns but never blocks.
    expect(button('Continue').hasAttribute('disabled')).toBe(false);
  });

  it('keeps Continue off until the CLI is usable', async () => {
    setup({ detection: DETECTED.missing });
    await screen.findByText('Not installed');
    expect(button('Continue').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Continue unlocks once the Claude CLI is ready.')).toBeTruthy();
  });

  it('says so when the tools could not be checked, and still lets the person go on', async () => {
    const fake = fakeClient();
    const failing = new SidecarClient({
      name: 'test',
      request: (method, params, signal) =>
        method === 'toolchain.detect'
          ? Promise.reject(new Error('down'))
          : (
              fake.client as unknown as {
                transport: SidecarTransport;
              }
            ).transport.request(method, params, signal),
    });
    render(
      <ToastProvider>
        <Onboarding client={failing} onFinish={vi.fn()} />
      </ToastProvider>,
    );
    await screen.findByText(/could not look for these tools/);
    await waitFor(() => {
      expect(button('Continue').hasAttribute('disabled')).toBe(false);
    });
  });
});

describe('step 2, projects folder', () => {
  it('cannot continue until a folder is chosen and the sidecar accepts it', async () => {
    const { user, updates } = setup({ settings: { onboardingStep: 'projects-folder' } });
    await screen.findByRole('heading', { level: 1, name: 'Choose your projects folder' });
    expect(button('Continue').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Continue unlocks once you choose a folder.')).toBeTruthy();

    choosing('/Users/ada/Projects');
    await user.click(button('Choose folder'));
    await screen.findByText('This folder exists and Frisket can write to it.');
    expect(updates).toContainEqual({ projectsFolder: { grantId: GRANT } });
    expect(screen.getByText('/Users/ada/Projects')).toBeTruthy();
    expect(button('Continue').hasAttribute('disabled')).toBe(false);
  });

  it('shows why a folder was refused and keeps Continue off', async () => {
    const { user } = setup({
      settings: { onboardingStep: 'projects-folder' },
      refuseFolder:
        'Frisket cannot write to that folder. Pick another one, or change its permissions.',
    });
    await screen.findByRole('heading', { level: 1, name: 'Choose your projects folder' });
    choosing('/Library/locked');
    await user.click(button('Choose folder'));
    const status = await screen.findByText(/cannot write to that folder/);
    expect(status.closest('[role="status"]')).not.toBeNull();
    expect(button('Continue').hasAttribute('disabled')).toBe(true);
  });

  it('does nothing when the dialog is cancelled', async () => {
    const { user, updates } = setup({ settings: { onboardingStep: 'projects-folder' } });
    await screen.findByRole('heading', { level: 1, name: 'Choose your projects folder' });
    await user.click(button('Choose folder'));
    expect(updates).toEqual([]);
    expect(button('Continue').hasAttribute('disabled')).toBe(true);
  });

  it('checks a folder saved earlier before Continue unlocks, and offers to choose another', async () => {
    const { calls } = setup({
      settings: { onboardingStep: 'projects-folder', projectsFolder: '/Users/ada/P' },
    });
    await screen.findByText('/Users/ada/P');
    await screen.findByText('This folder exists and Frisket can write to it.');
    expect(calls()).toContain('projects.checkFolder');
    expect(button('Choose another folder')).toBeTruthy();
    expect(button('Continue').hasAttribute('disabled')).toBe(false);
  });

  it('keeps Continue off when the saved folder no longer passes the check', async () => {
    setup({
      settings: { onboardingStep: 'projects-folder', projectsFolder: '/Users/ada/Gone' },
      failCheck: 'That folder does not exist. Pick a folder that is there.',
    });
    await screen.findByText(/does not exist/);
    expect(button('Continue').hasAttribute('disabled')).toBe(true);
    expect(button('Choose another folder')).toBeTruthy();
  });

  it('checks the folder again when the same path is picked after a failed check', async () => {
    const { user } = setup({
      settings: { onboardingStep: 'projects-folder', projectsFolder: '/Users/ada/Gone' },
      failCheck: 'That folder does not exist. Pick a folder that is there.',
    });
    await screen.findByText(/does not exist/);
    expect(button('Continue').hasAttribute('disabled')).toBe(true);

    choosing('/Users/ada/Gone');
    await user.click(button('Choose another folder'));
    await screen.findByText('This folder exists and Frisket can write to it.');
    expect(screen.queryByText(/does not exist/)).toBeNull();
    expect(button('Continue').hasAttribute('disabled')).toBe(false);
  });

  it.each([
    ['MacIntel', 'Finder', 'Cmd+Shift+G', '~/Projects'],
    ['Win32', 'File Explorer', 'Ctrl+L', 'C:\\Users\\you\\Projects'],
  ])('uses the wording of %s', async (platform, manager, shortcut, example) => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    setup({ settings: { onboardingStep: 'projects-folder' } });
    const help = await screen.findByText(new RegExp(`^Opens ${manager}\\.`));
    expect(help.textContent).toContain(shortcut);
    expect(screen.getByText(new RegExp('^Not chosen yet')).textContent).toContain(example);
  });
});

describe('moving through and finishing', () => {
  it('saves the step on every move, so a relaunch resumes there', async () => {
    const { user, updates, current } = setup();
    await screen.findByText('Ready');
    await user.click(button('Continue'));
    await screen.findByRole('heading', { level: 1, name: 'Choose your projects folder' });
    expect(updates).toContainEqual({ onboardingStep: 'projects-folder' });
    expect(current().onboardingStep).toBe('projects-folder');
    await user.click(button('Back'));
    await screen.findByRole('heading', { level: 1, name: 'Check this computer' });
    expect(current().onboardingStep).toBe('check-mac');
  });

  it('opens on the saved step', async () => {
    setup({ settings: { onboardingStep: 'standards-bar' } });
    await screen.findByRole('heading', { level: 1, name: 'Your standards bar' });
    expect(screen.getAllByText(/Coming later/).length).toBeGreaterThan(0);
  });

  it('finishes with only the first two steps and saves onboarded', async () => {
    const { user, onFinish, current } = setup();
    await screen.findByText('Ready');
    await user.click(button('Continue'));
    choosing('/Users/ada/Projects');
    await user.click(await screen.findByRole('button', { name: 'Choose folder' }));
    await screen.findByText('This folder exists and Frisket can write to it.');
    await user.click(button('Continue'));
    await screen.findByRole('heading', { level: 1, name: 'Default skills' });
    expect(primaryActions()).toHaveLength(1);
    await user.click(button('Finish setup'));
    await waitFor(() => {
      expect(onFinish).toHaveBeenCalledTimes(1);
    });
    expect(current()).toMatchObject({
      onboarded: true,
      onboardingStep: 'check-mac',
      projectsFolder: '/Users/ada/Projects',
    });
  });

  it('sends the person back to choose a folder when they finish without one', async () => {
    const { user, onFinish, current } = setup({ settings: { onboardingStep: 'default-skills' } });
    await screen.findByRole('heading', { level: 1, name: 'Default skills' });
    await user.click(button('Finish setup'));
    await screen.findByRole('heading', { level: 1, name: 'Choose your projects folder' });
    expect(onFinish).not.toHaveBeenCalled();
    expect(current().onboarded).toBe(false);
  });

  it('has one heading before the step heading, and no step announcement on top of focus', async () => {
    setup({ settings: { onboardingStep: 'default-skills', projectsFolder: '/Users/ada/P' } });
    await screen.findByRole('heading', { level: 1, name: 'Default skills' });
    expect(screen.queryByText(/^Step \d of 5/)).toBeNull();
    expect(screen.getAllByRole('heading').map((heading) => heading.tagName)).not.toContain('H2');
  });

  it('skips a later step to the next, and the last step has no skip', async () => {
    const { user } = setup({ settings: { onboardingStep: 'default-skills' } });
    await screen.findByRole('heading', { level: 1, name: 'Default skills' });
    await user.click(button('Skip this step'));
    await screen.findByRole('heading', { level: 1, name: 'Your standards bar' });
    await user.click(button('Skip this step'));
    await screen.findByRole('heading', { level: 1, name: 'Figma, optional' });
    expect(screen.queryByRole('button', { name: 'Skip this step' })).toBeNull();
    expect(button('Finish setup')).toBeTruthy();
  });

  it('says when the finish could not be saved and does not leave', async () => {
    const { user, onFinish } = setup({
      settings: { onboardingStep: 'default-skills', projectsFolder: '/Users/ada/P' },
      failUpdate: (patch) => (patch.onboarded === true ? 'disk full' : null),
    });
    await screen.findByRole('heading', { level: 1, name: 'Default skills' });
    await user.click(button('Finish setup'));
    await screen.findByText(/Could not save your setup: disk full/);
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('can be completed with the keyboard alone, focus following each new step heading', async () => {
    const { user, onFinish } = setup();
    await screen.findByText('Ready');
    const press = async (name: string | RegExp) => {
      const target = button(name);
      for (let hops = 0; document.activeElement !== target && hops < 40; hops += 1) {
        await user.tab();
      }
      expect(document.activeElement).toBe(target);
      await user.keyboard('{Enter}');
    };
    await press('Continue');
    const folderHeading = await screen.findByRole('heading', {
      level: 1,
      name: 'Choose your projects folder',
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(folderHeading);
    });
    choosing('/Users/ada/Projects');
    await press('Choose folder');
    await screen.findByText('This folder exists and Frisket can write to it.');
    await press('Continue');
    const skillsHeading = await screen.findByRole('heading', { level: 1, name: 'Default skills' });
    await waitFor(() => {
      expect(document.activeElement).toBe(skillsHeading);
    });
    await press('Finish setup');
    await waitFor(() => {
      expect(onFinish).toHaveBeenCalled();
    });
  });
});
