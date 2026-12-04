/** The info string of the fenced block an agent reply ends with to suggest next prompts. */
export const NEXT_PROMPTS_FENCE = 'frisket-next';

const FENCE_OPEN = '```' + NEXT_PROMPTS_FENCE;
const FENCE_CLOSE = '```';
const MAX_PROMPTS = 3;

/**
 * The system prompt every agent session starts with. It defines the next prompts convention the
 * panel reads: a fenced `frisket-next` block at the end of a reply, one prompt per line.
 */
export const AGENT_SYSTEM_PROMPT = [
  'You are the agent inside Frisket, a design studio for websites. Keep replies short.',
  'The panel shows plain text, so write plain sentences without Markdown, apart from the block below.',
  `End each reply with up to ${String(MAX_PROMPTS)} next prompts the person could send you, one per line, in a fenced code block tagged ${NEXT_PROMPTS_FENCE}:`,
  FENCE_OPEN,
  'Run the gate on Home',
  'Check the tablet menu next',
  FENCE_CLOSE,
  'Write each prompt the way the person would ask it, in under 60 characters. Leave the block out when there is no useful next step.',
].join('\n');

export interface SplitReply {
  /** The reply without the next prompts block. */
  readonly body: string;
  readonly prompts: readonly string[];
}

/** One prompt line without list markers; null for an empty line. */
function promptOf(line: string): string | null {
  const text = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim();
  return text.length === 0 ? null : text;
}

/**
 * Split an agent reply into its text and its suggested next prompts. While the block is still
 * streaming (opened, not closed) it is hidden and no prompts are offered yet.
 */
export function splitReply(text: string): SplitReply {
  const start = text.lastIndexOf(FENCE_OPEN);
  if (start === -1) return { body: text, prompts: [] };
  const before = text.slice(0, start).trimEnd();
  const lineEnd = text.indexOf('\n', start);
  if (lineEnd === -1) return { body: before, prompts: [] };
  const end = text.indexOf(FENCE_CLOSE, lineEnd + 1);
  if (end === -1) return { body: before, prompts: [] };
  const prompts = text
    .slice(lineEnd + 1, end)
    .split('\n')
    .map(promptOf)
    .filter((prompt): prompt is string => prompt !== null)
    .slice(0, MAX_PROMPTS);
  const after = text.slice(end + FENCE_CLOSE.length).trim();
  return { body: after.length === 0 ? before : `${before}\n\n${after}`, prompts };
}
