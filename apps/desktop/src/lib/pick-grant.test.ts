import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke, isTauri } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string) => Promise<unknown>>(),
  isTauri: vi.fn<() => boolean>(() => true),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri }));

import { pickGrant } from './pick-grant.ts';

const GRANT = {
  grantId: '9a7e4c2b-1d3f-4b5a-8c6e-0f2d4b6a8c1e',
  path: '/Users/me/Sites/a',
  expiresAt: '2026-12-04T10:05:00.000Z',
};

beforeEach(() => {
  invoke.mockReset();
  isTauri.mockReturnValue(true);
});

describe('pickGrant', () => {
  it.each([
    ['project-location', 'pick_project_location'],
    ['projects-folder', 'pick_projects_folder'],
    ['claude-cli', 'pick_claude_cli'],
  ] as const)('opens the %s picker through %s', async (kind, command) => {
    invoke.mockResolvedValueOnce(GRANT);
    expect(await pickGrant(kind)).toEqual(GRANT);
    expect(invoke).toHaveBeenCalledWith(command);
  });

  it('returns null when the dialog is cancelled', async () => {
    invoke.mockResolvedValueOnce(null);
    expect(await pickGrant('claude-cli')).toBeNull();
  });

  it('refuses an answer that is not a grant', async () => {
    invoke.mockResolvedValueOnce({ path: '/bin/sh' });
    await expect(pickGrant('claude-cli')).rejects.toThrow('unexpected answer');
  });

  it('passes on the shell error message', async () => {
    invoke.mockRejectedValueOnce({
      code: 'sidecar-not-running',
      message: 'the sidecar is not running',
    });
    await expect(pickGrant('claude-cli')).rejects.toThrow('the sidecar is not running');
  });

  it('needs the desktop app', async () => {
    isTauri.mockReturnValue(false);
    await expect(pickGrant('claude-cli')).rejects.toThrow('needs the desktop app');
    expect(invoke).not.toHaveBeenCalled();
  });
});
