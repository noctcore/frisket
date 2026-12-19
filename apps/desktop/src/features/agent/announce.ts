import type { PermissionBlock, Turn } from '../../lib/session-state.ts';
import { splitReply } from './next-prompts.ts';
import { permissionAnnouncement } from './permission-copy.ts';

/** The reply a finished turn gives, without the next prompts block. */
export function replyText(turn: Turn): string {
  const text = turn.blocks
    .filter((block) => block.kind === 'text')
    .map((block) => block.text)
    .join('\n\n');
  return splitReply(text).body.trim();
}

/** The requests of a turn that wait for an answer here, oldest first. */
export function waitingRequests(turn: Turn | undefined): PermissionBlock[] {
  return (turn?.blocks ?? []).filter(
    (block): block is PermissionBlock =>
      block.kind === 'permission' && block.status === 'open' && block.live,
  );
}

/** Why a turn failed, in plain words where the provider's message is technical. */
export function failureText(turn: Turn): string {
  if (turn.error?.code === 'permission-timeout') {
    return 'The permission request went unanswered, so the turn stopped.';
  }
  return turn.error?.message ?? 'The agent stopped.';
}

/**
 * What the panel's polite live region says when a turn changes state. Only the newest turn is
 * announced, once per state, so old messages are never read again and streamed chunks are not
 * read one by one: the whole reply is read when it is done.
 */
export function announcementFor(turn: Turn, lastCall = false): string {
  switch (turn.status) {
    case 'running': {
      // A request the agent waits on, or one just answered with nothing after it yet.
      const last = turn.blocks.at(-1);
      return last?.kind === 'permission'
        ? permissionAnnouncement(last, lastCall, waitingRequests(turn).length)
        : 'The agent is working.';
    }
    case 'completed': {
      const reply = replyText(turn);
      return reply.length === 0 ? 'The agent finished.' : `The agent replied: ${reply}`;
    }
    case 'interrupted':
      return 'Stopped.';
    case 'max-turns':
      return 'The agent stopped at its step limit.';
    case 'failed':
      return `The agent hit a problem: ${failureText(turn)}`;
    case 'cut-off':
      return 'The agent restarted, so this conversation ended.';
  }
}
