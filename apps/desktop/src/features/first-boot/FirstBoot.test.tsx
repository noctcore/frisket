// @vitest-environment happy-dom
import type { ProviderDetection } from '@frisket/contracts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '../../components/index.ts';
import { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarTransport } from '../../lib/transport.ts';
import { FirstBoot } from './FirstBoot.tsx';

const { openUrl } = vi.hoisted(() => ({
  openUrl: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }));

const READY: ProviderDetection = {
  providerId: 'claude',
  displayName: 'Claude Code',
  installed: true,
  executablePath: '/usr/local/bin/claude',
  version: '2.1.4',
  auth: 'logged-in',
  authMethod: 'claude.ai',
  problems: [],
};
const MISSING: ProviderDetection = {
  ...READY,
  installed: false,
  auth: 'unknown',
  executablePath: undefined,
  version: undefined,
  authMethod: undefined,
};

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

  it('too old: shows what the CLI reported and the update command', async () => {
    setup([
      {
        ...READY,
        version: '1.0.3',
        problems: ['claude 1.0.3 is older than 2.1.0; update it with `claude update`.'],
      },
    ]);
    await settled('Update needed');
    expect(screen.getByText(/claude 1\.0\.3 is older than 2\.1\.0/)).toBeTruthy();
    expect(screen.getByText('claude update')).toBeTruthy();
    expect(primaryActions().map((button) => button.textContent)).toEqual(['Check again']);
  });

  it('signed out: how to sign in, a link to the login page, and no claim that it is signed in', async () => {
    const { user } = setup([{ ...READY, auth: 'logged-out', authMethod: undefined }]);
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
    const { user, onContinue } = setup([{ ...READY, auth: 'unknown', authMethod: undefined }]);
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

  it('sidecar unreachable: says so in an alert and offers Check again', async () => {
    setup(new Error('sidecar exited'));
    expect((await screen.findByRole('alert')).textContent).toContain('sidecar exited');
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
