import type { Turn } from '../../lib/session-state.ts';
import { splitReply } from './next-prompts.ts';

/** The reply a finished turn gives, without the next prompts block. */
export function replyText(turn: Turn): string {
  const text = turn.blocks
    .filter((block) => block.kind === 'text')
    .map((block) => block.text)
    .join('\n\n');
  return splitReply(text).body.trim();
}

/**
 * What the panel's polite live region says when a turn changes state. Only the newest turn is
 * announced, once per state, so old messages are never read again and streamed chunks are not
 * read one by one: the whole reply is read when it is done.
 */
export function announcementFor(turn: Turn): string {
  switch (turn.status) {
    case 'running':
      return 'The agent is working.';
    case 'completed': {
      const reply = replyText(turn);
      return reply.length === 0 ? 'The agent finished.' : `The agent replied: ${reply}`;
    }
    case 'interrupted':
      return 'Stopped.';
    case 'max-turns':
      return 'The agent stopped at its step limit.';
    case 'failed':
      return `The agent hit a problem: ${turn.error?.message ?? 'unknown error'}`;
    case 'cut-off':
      return 'The agent restarted, so this conversation ended.';
  }
}
