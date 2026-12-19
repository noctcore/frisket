import { execFile } from 'node:child_process';

import type { ToolDetection, ToolId } from '@frisket/contracts';

import { gitEnvironment } from '../projects/git.ts';

export const TOOL_TIMEOUT_MS = 5_000;
const OUTPUT_MAX_BYTES = 16_384;

const TOOLS: readonly { readonly toolId: ToolId; readonly displayName: string }[] = [
  { toolId: 'node', displayName: 'Node' },
  { toolId: 'bun', displayName: 'Bun' },
  { toolId: 'git', displayName: 'Git' },
];

/** Runs `<tool> --version` and returns what it printed, or null when it did not run. */
export type RunVersion = (tool: ToolId) => Promise<string | null>;

const runVersion: RunVersion = (tool) =>
  new Promise((resolve) => {
    execFile(
      tool,
      ['--version'],
      {
        env: gitEnvironment(process.env),
        timeout: TOOL_TIMEOUT_MS,
        maxBuffer: OUTPUT_MAX_BYTES,
        windowsHide: true,
        shell: false,
      },
      (error, stdout) => {
        resolve(error === null ? stdout : null);
      },
    );
  });

/** The version number in a tool's output, such as `v22.1.0`, `1.3.5` or `git version 2.45.1`. */
export function parseVersion(output: string): string | undefined {
  return /\d+(?:\.\d+)+/.exec(output)?.[0];
}

/** Which of Node, Bun and Git answer on this computer, and their versions. Never throws. */
export async function detectToolchain(run: RunVersion = runVersion): Promise<ToolDetection[]> {
  return Promise.all(
    TOOLS.map(async ({ toolId, displayName }): Promise<ToolDetection> => {
      const output = await run(toolId).catch(() => null);
      if (output === null) return { toolId, displayName, installed: false };
      const version = parseVersion(output);
      return version === undefined
        ? { toolId, displayName, installed: true }
        : { toolId, displayName, installed: true, version };
    }),
  );
}
