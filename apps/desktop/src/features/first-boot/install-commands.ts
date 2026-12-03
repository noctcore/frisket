/** The systems first boot has install steps for. */
export type DesktopOs = 'macos' | 'windows' | 'linux';

export const OS_LABELS: Record<DesktopOs, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
};

/** Anthropic's native installer for the Claude CLI, per system. */
export const INSTALL_COMMANDS: Record<
  DesktopOs,
  { readonly shell: string; readonly command: string }
> = {
  macos: { shell: 'Terminal', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
  linux: { shell: 'a terminal', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
  windows: { shell: 'PowerShell', command: 'irm https://claude.ai/install.ps1 | iex' },
};

export const UPDATE_COMMAND = 'claude update';
export const SIGN_IN_COMMAND = 'claude';

/** The page that explains how Frisket uses the Claude login. A constant, bundled URL. */
export const CLAUDE_LOGIN_DOC_URL =
  'https://github.com/noctcore/frisket/blob/main/docs/claude-login.md';

/** The system this window runs on, from the user agent; Linux when nothing matches. */
export function detectOs(platform: string): DesktopOs {
  // Mac first: "darwin" contains "win".
  if (/mac|darwin|iphone|ipad/i.test(platform)) return 'macos';
  if (/win/i.test(platform)) return 'windows';
  return 'linux';
}
