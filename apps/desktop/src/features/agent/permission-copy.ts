import { hasHiddenCharacters } from '@frisket/contracts';

import type { PermissionBlock } from '../../lib/session-state.ts';
import { revealText } from './reveal.ts';

const forwardSlashes = (path: string): string => path.replace(/\\/g, '/');

/**
 * `path` relative to the project folder when it lies inside it, else as given. Either separator
 * counts, and a Windows drive path compares without case, as Windows does.
 */
export function inProject(path: string, folder: string | null): string {
  if (folder === null) return path;
  const windows = /^[a-z]:[\\/]/i.test(folder);
  const fold = (text: string): string => (windows ? text.toLowerCase() : text);
  const prefix = `${forwardSlashes(folder).replace(/\/+$/, '')}/`;
  const plain = forwardSlashes(path);
  return fold(plain).startsWith(fold(prefix)) ? plain.slice(prefix.length) : path;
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

/** The file a file tool writes, relative to the project; callers reveal hidden characters. */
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

/** What "allow for this chat" covers, as a button says it. */
export function sessionButtonText(block: PermissionBlock): string {
  switch (block.grantScope) {
    case 'exact-command':
      return 'Allow this exact command for this chat';
    case 'project-files':
      return 'Allow edits to files in this project for this chat';
    case 'tool':
      return `Allow every ${block.toolName} call for this chat`;
  }
}

/** The full scope of "allow for this chat", read with its button and shown under it. */
export function sessionScopeText(block: PermissionBlock): string {
  switch (block.grantScope) {
    case 'exact-command':
      return "Only this command, character for character, runs again without asking, and it runs whatever the project's scripts say at that time. Any other command still asks.";
    case 'project-files':
      return `Later ${block.toolName} calls on files in this project run without asking, except files in a .git or .frisket folder, which always ask.`;
    case 'tool':
      return `Every later ${block.toolName} call in this project runs without asking until the chat ends.`;
  }
}

/** What a session approval covered, as the transcript records it. */
function allowedForChat(block: PermissionBlock): string {
  switch (block.grantScope) {
    case 'exact-command':
      return 'Allowed this exact command for this chat';
    case 'project-files':
      return `Allowed ${block.toolName} on files in this project for this chat`;
    case 'tool':
      return `Allowed every ${block.toolName} call for this chat`;
  }
}

/**
 * Why "allow for this chat" is not offered for a request the person could otherwise approve
 * for the chat; null when nothing stands in the way.
 */
export function sessionRefusal(block: PermissionBlock): 'hidden' | 'cut' | 'protected' | null {
  if (hasHiddenText(block)) return 'hidden';
  if (block.preview?.truncated === true) return 'cut';
  if (!block.canAllowSession) return 'protected';
  return null;
}

/** True when the command or the file path has characters that would not show. */
export function hasHiddenText(block: PermissionBlock): boolean {
  if (block.preview === null) return false;
  return hasHiddenCharacters(
    block.preview.kind === 'command' ? block.preview.command : block.preview.path,
  );
}

/** How a request ended, as the transcript says it. */
export function outcomeText(block: PermissionBlock): string {
  // A request with no recorded end (one replayed from a stored transcript) was never answered here.
  if (block.status === 'open') return 'No answer recorded';
  switch (block.status) {
    case 'allow-once':
      return 'Allowed once';
    case 'allow-session':
      return allowedForChat(block);
    case 'deny':
      return 'Denied';
    case 'timed-out':
      return block.timeoutMs === null
        ? 'Denied, no answer in time'
        : `Denied, no answer in ${spokenDuration(block.timeoutMs)}`;
    case 'cancelled':
      return 'Not answered, the turn ended';
  }
}

/** The seconds left at which the countdown is read out once. */
export const LAST_CALL_SECONDS = 30;

/** "3 requests waiting." for the open requests of a turn; empty when there is nothing to add. */
function waitingText(count: number, includesThis: boolean): string {
  if (count === 0 || (includesThis && count === 1)) return '';
  return ` ${String(count)} ${count === 1 ? 'request' : 'requests'} waiting.`;
}

/**
 * What the panel's live region says about a permission request: the ask when it arrives, a
 * single reminder when it is about to time out, and the answer once it is given. `waiting` is
 * how many requests of the turn are open, said when there is more than the one announced.
 */
export function permissionAnnouncement(
  block: PermissionBlock,
  lastCall: boolean,
  waiting = 0,
): string {
  const asking = block.status === 'open' && block.live;
  const others = waitingText(waiting, asking);
  if (!asking) {
    return `${outcomeText(block)}: ${revealText(requestAction(block))}.${others}`;
  }
  const ask = `The agent asks to ${revealText(requestAction(block))}.`;
  if (lastCall) {
    return `${ask} ${String(LAST_CALL_SECONDS)} seconds left to answer.${others}`;
  }
  return block.timeoutMs === null
    ? `${ask}${others}`
    : `${ask} It is denied if you do not answer within ${spokenDuration(block.timeoutMs)}.${others}`;
}
