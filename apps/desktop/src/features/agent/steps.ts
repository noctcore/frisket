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

/** The most of a failed step's error text the row shows. */
export const MAX_STEP_ERROR = 2048;

/**
 * Why a step failed: the tool's own error text, trimmed and cut to 2 KB, or null when the step
 * did not fail or said nothing. Shown as plain text, never as markup.
 */
export function stepError(step: ToolBlock): string | null {
  if (step.result?.isError !== true) return null;
  const text = step.result.content.trim();
  if (text.length === 0) return null;
  return text.length > MAX_STEP_ERROR ? `${text.slice(0, MAX_STEP_ERROR)}\n[more not shown]` : text;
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
