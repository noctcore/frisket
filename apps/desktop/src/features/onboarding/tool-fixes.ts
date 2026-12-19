import type { ToolId } from '@frisket/contracts';

import type { DesktopOs } from '../first-boot/install-commands.ts';

export interface ToolInfo {
  /** What Frisket uses the tool for, said once under its name. */
  readonly purpose: string;
  /** True when Frisket cannot create projects without it. */
  readonly needed: boolean;
  /** The command that installs it on each system, or null when there is no single command. */
  readonly install: Record<DesktopOs, string | null>;
  /** The page to install from when there is no command. */
  readonly downloadHint: string;
}

export const TOOLS: Record<ToolId, ToolInfo> = {
  git: {
    purpose: 'Keeps a history of every change Frisket makes to a project.',
    needed: true,
    install: {
      macos: 'xcode-select --install',
      windows: 'winget install --id Git.Git -e',
      linux: 'sudo apt install git',
    },
    downloadHint: 'Install Git from git-scm.com.',
  },
  node: {
    purpose: 'Runs a project preview and build. Version 20.19 or newer, or 22.12 or newer.',
    needed: false,
    install: {
      macos: 'brew install node',
      windows: 'winget install OpenJS.NodeJS.LTS',
      linux: null,
    },
    downloadHint: 'Install the current LTS from nodejs.org.',
  },
  bun: {
    purpose: 'A fast runner some project tools use.',
    needed: false,
    install: {
      macos: 'curl -fsSL https://bun.sh/install | bash',
      windows: 'powershell -c "irm bun.sh/install.ps1 | iex"',
      linux: 'curl -fsSL https://bun.sh/install | bash',
    },
    downloadHint: 'Install Bun from bun.sh.',
  },
};

/** The order the tools are listed in: the one that is needed first. */
export const TOOL_ORDER: readonly ToolId[] = ['git', 'node', 'bun'];

/** What each system calls its file manager and the shortcut that types a path in its folder dialog. */
export const PLATFORM_COPY: Record<
  DesktopOs,
  { readonly fileManager: string; readonly exampleFolder: string; readonly typePathTip: string }
> = {
  macos: {
    fileManager: 'Finder',
    exampleFolder: '~/Projects',
    typePathTip: 'In the dialog, press Cmd+Shift+G to type or paste a path.',
  },
  windows: {
    fileManager: 'File Explorer',
    exampleFolder: 'C:\\Users\\you\\Projects',
    typePathTip: 'In the dialog, press Ctrl+L to type or paste a path.',
  },
  linux: {
    fileManager: 'your file manager',
    exampleFolder: '~/Projects',
    typePathTip: 'In the dialog, press Ctrl+L to type or paste a path.',
  },
};
