import type { PermissionOutcome } from '@frisket/contracts';

import type { PermissionBlock } from '../../lib/session-state.ts';

/** `path` relative to the project folder when it lies inside it, else as given. */
export function inProject(path: string, folder: string | null): string {
  if (folder === null) return path;
  const prefix = `${folder.replace(/[\\/]+$/, '')}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** The last segment of a folder path, for naming where the agent works. */
export function folderName(path: string): string {
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .at(-1) ?? path
  );
}

const SHELL_TOOLS = new Set(['Bash']);
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'NotebookEdit']);

function fileOf(block: PermissionBlock): string | null {
  return block.preview?.kind === 'file-write' && block.preview.path.length > 0
    ? inProject(block.preview.path, block.projectPath)
    : null;
}

/**
 * What the call acts on, for the line that records the answer: the command's first line, the
 * file, or the tool name when there is no preview.
 */
export function requestTarget(block: PermissionBlock): string {
  if (block.preview?.kind === 'command') {
    return `${block.toolName} ${block.preview.command.split('\n')[0] ?? ''}`.trim();
  }
  const file = fileOf(block);
  return file === null ? block.toolName : `${block.toolName} ${file}`;
}

/** What the agent wants to do, as a verb phrase: "run a command", "change index.html". */
export function requestAction(block: PermissionBlock): string {
  if (SHELL_TOOLS.has(block.toolName)) return 'run a command';
  const file = fileOf(block);
  if (EDIT_TOOLS.has(block.toolName)) return `change ${file ?? 'a file'}`;
  if (block.toolName === 'Write') return `write ${file ?? 'a file'}`;
  return `use ${block.toolName}`;
}

/** The card's question, which names the action so the buttons can stay short. */
export function requestQuestion(block: PermissionBlock): string {
  if (SHELL_TOOLS.has(block.toolName)) return 'Run this command?';
  const action = requestAction(block);
  return `${action.charAt(0).toUpperCase()}${action.slice(1)}?`;
}

/** A duration in plain words: "2 minutes", "90 seconds", "1 minute". */
export function spokenDuration(ms: number): string {
  const seconds = Math.round(ms / 1_000);
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${String(minutes)} minute${minutes === 1 ? '' : 's'}`;
  }
  return `${String(seconds)} second${seconds === 1 ? '' : 's'}`;
}

/** Seconds as a clock: 102 is "1:42". */
export function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** How a request ended, as the transcript says it. */
export function outcomeText(outcome: PermissionOutcome, timeoutMs: number | null): string {
  switch (outcome) {
    case 'allow-once':
      return 'Allowed once';
    case 'allow-session':
      return 'Allowed for this chat';
    case 'deny':
      return 'Denied';
    case 'timed-out':
      return timeoutMs === null
        ? 'Denied, no answer in time'
        : `Denied, no answer in ${spokenDuration(timeoutMs)}`;
    case 'cancelled':
      return 'Not answered, the turn ended';
  }
}

/** The seconds left at which the countdown is read out once. */
export const LAST_CALL_SECONDS = 30;

/**
 * What the panel's live region says about a permission request: the ask when it arrives, a
 * single reminder when it is about to time out, and the answer once it is given.
 */
export function permissionAnnouncement(block: PermissionBlock, secondsLeft: number | null): string {
  if (block.status !== 'open') {
    return `${outcomeText(block.status, block.timeoutMs)}: ${requestAction(block)}.`;
  }
  const ask = `The agent asks to ${requestAction(block)}.`;
  if (secondsLeft !== null && secondsLeft <= LAST_CALL_SECONDS) {
    return `${ask} ${String(LAST_CALL_SECONDS)} seconds left to answer.`;
  }
  return block.timeoutMs === null
    ? ask
    : `${ask} It is denied if you do not answer within ${spokenDuration(block.timeoutMs)}.`;
}
