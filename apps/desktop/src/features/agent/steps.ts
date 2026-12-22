import type { PermissionBlock, ToolBlock, TurnBlock } from '../../lib/session-state.ts';

/** The input fields that name what a tool worked on, most specific first. */
const TARGET_FIELDS = ['file_path', 'path', 'notebook_path', 'pattern', 'command', 'url', 'query'];

const MAX_TARGET = 64;

/** What a tool call worked on, shortened and relative to the project folder when inside it. */
export function stepTarget(input: unknown, cwd: string | null): string {
  if (typeof input !== 'object' || input === null) return '';
  const fields = input as Record<string, unknown>;
  const raw = TARGET_FIELDS.map((field) => fields[field]).find(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  if (raw === undefined) return '';
  const prefix = cwd === null ? null : `${cwd.replace(/[\\/]+$/, '')}/`;
  const relative = prefix !== null && raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  const line = relative.split('\n')[0] ?? '';
  return line.length > MAX_TARGET ? `${line.slice(0, MAX_TARGET - 1)}…` : line;
}

/** The most characters of a failed step's error text the row shows. */
export const MAX_STEP_ERROR = 2048;

/** Bidirectional controls (they can reorder text to mislead) and control codes other than newline and tab. */
const HIDDEN_CONTROLS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/** A character that still shows once hidden controls are stripped and the text is trimmed. */
const VISIBLE =
  // eslint-disable-next-line no-control-regex
  /[^\s\u0000-\u0008\u000B-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

/**
 * Plain text as a step shows it: hidden controls removed, trimmed, cut to `max` characters. Only
 * the head of a long text is read (twice the limit in code units covers every character).
 */
function cleanText(text: string, max: number): string {
  const limit = max * 2 + 2;
  const long = text.length > limit;
  const clean = (long ? text.slice(0, limit) : text).replace(HIDDEN_CONTROLS, '').trim();
  const characters = Array.from(clean);
  return long || characters.length > max
    ? `${characters.slice(0, max).join('')}\n[more not shown]`
    : clean;
}

/**
 * Why a step failed: the tool's own error text with hidden controls removed, trimmed and cut to
 * 2048 characters (never inside a character), or null when the step did not fail or said
 * nothing. Shown as plain text, never as markup.
 */
export function stepError(step: ToolBlock): string | null {
  if (step.result?.isError !== true) return null;
  const text = cleanText(step.result.content, MAX_STEP_ERROR);
  return text.length === 0 ? null : text;
}

/** The most characters of a step's input or result its details show. */
export const MAX_STEP_DETAIL = 4000;

/**
 * What a step was given, for its details: a shell command as the command itself, anything else
 * as indented JSON. Empty when there was nothing to show.
 */
export function stepInput(step: ToolBlock): string {
  const { input } = step;
  if (typeof input !== 'object' || input === null) return '';
  const fields = input as Record<string, unknown>;
  const command = fields.command;
  if (step.toolName === 'Bash' && typeof command === 'string') {
    return cleanText(command, MAX_STEP_DETAIL);
  }
  if (Object.keys(fields).length === 0) return '';
  return cleanText(JSON.stringify(fields, null, 2), MAX_STEP_DETAIL);
}

/** Whether a step has details to open, without reading them (they are read only when shown). */
export function stepHasDetails(step: ToolBlock): boolean {
  const { input, result } = step;
  if (result !== null && !result.isError && VISIBLE.test(result.content)) return true;
  if (typeof input !== 'object' || input === null) return false;
  const command = (input as Record<string, unknown>).command;
  if (step.toolName === 'Bash' && typeof command === 'string') return VISIBLE.test(command);
  return Object.keys(input).length > 0;
}

/** What a step that worked gave back, for its details; null while running, failed or silent. */
export function stepOutput(step: ToolBlock): string | null {
  if (step.result === null || step.result.isError) return null;
  const text = cleanText(step.result.content, MAX_STEP_DETAIL);
  return text.length === 0 ? null : text;
}

/** A turn's blocks with consecutive tool calls grouped, so each run of steps collapses as one. */
export type TurnPart =
  | { readonly kind: 'text'; readonly text: string; readonly last: boolean }
  | { readonly kind: 'steps'; readonly steps: readonly ToolBlock[] }
  | { readonly kind: 'permission'; readonly block: PermissionBlock };

export function groupBlocks(blocks: readonly TurnBlock[]): readonly TurnPart[] {
  const parts: TurnPart[] = [];
  const lastText = blocks.findLastIndex((block) => block.kind === 'text');
  blocks.forEach((block, index) => {
    if (block.kind === 'text') {
      parts.push({ kind: 'text', text: block.text, last: index === lastText });
      return;
    }
    if (block.kind === 'permission') {
      parts.push({ kind: 'permission', block });
      return;
    }
    const previous = parts.at(-1);
    if (previous?.kind === 'steps') {
      parts[parts.length - 1] = { kind: 'steps', steps: [...previous.steps, block] };
    } else {
      parts.push({ kind: 'steps', steps: [block] });
    }
  });
  return parts;
}

/** The distinct files a turn touched, in the order first touched, with the latest operation. */
export function touchedFiles(
  edits: readonly { readonly path: string; readonly operation: string }[],
): readonly { readonly path: string; readonly operation: string }[] {
  const byPath = new Map<string, string>();
  for (const edit of edits) {
    byPath.delete(edit.path);
    byPath.set(edit.path, edit.operation);
  }
  return [...byPath].map(([path, operation]) => ({ path, operation }));
}
