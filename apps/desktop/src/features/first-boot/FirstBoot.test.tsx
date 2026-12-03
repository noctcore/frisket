// @vitest-environment happy-dom
import type { ProviderDetection } from '@frisket/contracts';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '../../components/index.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { DETECTED } from './fixtures/claude-detections.ts';
import { FirstBoot } from './FirstBoot.tsx';

const { openUrl } = vi.hoisted(() => ({
  openUrl: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

// What the real detector returns for each CLI state (kept in step with it by the providers tests).
const READY = DETECTED.ready;
const MISSING = DETECTED.missing;

/** A client whose detection answers come from `answers`, one per request, the last repeating. */
function clientFor(...answers: (readonly ProviderDetection[] | Error)[]) {
  let call = 0;
  const transport: SidecarTransport = {
    name: 'test',
    request: () => {
      const answer = answers[Math.min(call, answers.length - 1)];
      call += 1;
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ providers: answer });
    },
  };
  return new SidecarClient(transport);
}

function setup(...answers: (readonly ProviderDetection[] | Error)[]) {
  const onContinue = vi.fn();
  render(
    <ToastProvider>
      <FirstBoot client={clientFor(...answers)} onContinue={onContinue} />
    </ToastProvider>,
  );
  return { onContinue, user: userEvent.setup() };
}

/** The accent buttons on screen: there must be exactly one. */
function primaryActions(): HTMLElement[] {
  return screen
    .getAllByRole('button')
    .filter((button) => button.className.split(' ').includes('bg-accent'));
}

async function settled(pill: string) {
  await screen.findByText(pill);
}

describe('FirstBoot states', () => {
  it('not installed: install steps for the chosen system, Check again as the one primary action', async () => {
    const { user } = setup([MISSING]);
    await settled('Not installed');
    expect(screen.getByText(/Install it from/)).toBeTruthy();
    const system = screen.getByRole('radiogroup', { name: 'Your system' });
    expect(system).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'Windows' }));
    expect(screen.getByText('irm https://claude.ai/install.ps1 | iex')).toBeTruthy();
    await user.click(screen.getByRole('radio', { name: 'macOS' }));
    expect(screen.getByText('curl -fsSL https://claude.ai/install.sh | bash')).toBeTruthy();
    expect(primaryActions().map((button) => button.textContent)).toEqual(['Check again']);
    expect(screen.queryByRole('button', { name: /Continue/ })).toBeNull();
    expect(screen.getByText('Continue unlocks once the CLI is installed.')).toBeTruthy();
  });

  it('not reported at all counts as not installed', async () => {
    setup([]);
    await settled('Not installed');
  });

  it('too old: says which version it found and gives the update command', async () => {
    setup([DETECTED.outdated]);
    await settled('Update needed');
    expect(screen.getByText(/This claude is version 1\.0\.3/).textContent).toBe(
      'This claude is version 1.0.3, older than Frisket supports.',
    );
    expect(screen.getByText('claude update')).toBeTruthy();
    expect(primaryActions().map((button) => button.textContent)).toEqual(['Check again']);
  });

  it('too old and signed out: the update comes first, without the login problem', async () => {
    setup([DETECTED.outdatedSignedOut]);
    await settled('Update needed');
    expect(screen.getByText(/This claude is version 1\.0\.3/)).toBeTruthy();
    expect(screen.queryByText(/is not signed in\. Run/)).toBeNull();
  });

  it('version unreadable: a fixed sentence on screen, the raw error only in the console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const raw = 'Could not read the claude CLI version (spawn /Users/me/.local/bin/claude EACCES).';
    setup([{ ...DETECTED.versionUnreadable, problems: [raw] }]);
    await settled('Update needed');
    expect(screen.getByText(/could not read the version/).textContent).toBe(
      'Frisket could not read the version of this claude. Update it; if that does not help, reinstall it.',
    );
    expect(document.body.textContent).not.toContain('/Users/me');
    expect(warn).toHaveBeenCalledWith('Claude CLI detection reported:', [raw]);
    warn.mockRestore();
  });

  it('signed out: how to sign in, a link to the login page, and no claim that it is signed in', async () => {
    const { user } = setup([DETECTED.signedOut]);
    await settled('Not signed in');
    expect(screen.getByText(/sign in with your Claude account/)).toBeTruthy();
    expect(screen.queryByText(/signed-in CLI/)).toBeNull();
    expect(screen.getByText('not signed in')).toBeTruthy();
    expect(primaryActions().map((button) => button.textContent)).toEqual(['Check again']);
    await user.click(screen.getByRole('button', { name: /How Frisket uses your Claude login/ }));
    expect(openUrl).toHaveBeenCalledWith(
      'https://github.com/noctcore/frisket/blob/main/docs/claude-login.md',
    );
  });

  it('login unknown: can continue, with a note on signing in later', async () => {
    const { user, onContinue } = setup([DETECTED.loginUnknown]);
    await settled('Login not confirmed');
    expect(screen.getByText(/did not say whether it is signed in/)).toBeTruthy();
    expect(primaryActions().map((button) => button.textContent)).toEqual(['Continue to setup']);
    await user.click(screen.getByRole('button', { name: 'Continue to setup' }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('ready: the facts in mono and Continue as the one primary action', async () => {
    setup([READY]);
    await settled('Ready');
    expect(screen.getByText('/usr/local/bin/claude')).toBeTruthy();
    expect(screen.getByText('signed in, claude.ai')).toBeTruthy();
    expect(primaryActions().map((button) => button.textContent)).toEqual(['Continue to setup']);
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('sidecar unreachable: a fixed sentence in an alert, the raw error only in the console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    setup(new Error('sidecar exited with code 1 (/Users/me/Library/frisket)'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Frisket could not check this computer');
    expect(alert.textContent).not.toContain('sidecar exited');
    expect(document.body.textContent).not.toContain('/Users/me');
    expect(warn).toHaveBeenCalledWith(
      'Claude CLI detection failed:',
      'sidecar exited with code 1 (/Users/me/Library/frisket)',
    );
    warn.mockRestore();
    expect(primaryActions().map((button) => button.textContent)).toEqual(['Check again']);
  });

  it('Check again runs detection again and shows the new state', async () => {
    const { user } = setup([MISSING], [READY]);
    await settled('Not installed');
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await settled('Ready');
    await waitFor(() => {
      expect(primaryActions().map((button) => button.textContent)).toEqual(['Continue to setup']);
    });
  });
});

describe('copying a command', () => {
  /** Runs after user-event's setup, which installs a clipboard stub of its own. */
  async function copyWith(clipboard: Partial<Clipboard> | undefined): Promise<string> {
    setup([MISSING]);
    await settled('Not installed');
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
    try {
      fireEvent.click(screen.getByRole('button', { name: /Copy/ }));
      const toast = await screen.findByText(/Command copied|Could not copy/);
      return toast.textContent;
    } finally {
      if (original === undefined) Reflect.deleteProperty(navigator, 'clipboard');
      else Object.defineProperty(navigator, 'clipboard', original);
    }
  }

  it('says it copied when the clipboard takes it', async () => {
    expect(await copyWith({ writeText: () => Promise.resolve() })).toBe('Command copied');
  });

  it('says how to copy by hand when there is no clipboard', async () => {
    expect(await copyWith(undefined)).toBe('Could not copy');
  });
});
