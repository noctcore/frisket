import { AsyncLocalStorage } from 'node:async_hooks';

import { now } from '../clock.ts';
import { GIT_TIMEOUT_MS, GitError, type GitPlumbing } from '../projects/git.ts';

/**
 * How long one request may spend on proposal work as a whole: every git step it runs shares this
 * one deadline. The desktop relay waits 300 s for these methods, so the sidecar always answers
 * (with a timeout error at worst) before the relay gives up.
 */
export const PROPOSAL_DEADLINE_MS = 240_000;

const deadlines = new AsyncLocalStorage<number>();

/**
 * Run `work` under one deadline. A call already under a deadline keeps it, so a request that
 * recovers, then lists, shares a single budget.
 */
export function withDeadline<T>(work: () => Promise<T>, ms = PROPOSAL_DEADLINE_MS): Promise<T> {
  if (deadlines.getStore() !== undefined) return work();
  return deadlines.run(now().getTime() + ms, work);
}

/**
 * Run `work` under a deadline of its own, whatever surrounds it: the capture after a turn runs
 * long after the request that started the turn has answered.
 */
export function withFreshDeadline<T>(
  work: () => Promise<T>,
  ms = PROPOSAL_DEADLINE_MS,
): Promise<T> {
  return deadlines.run(now().getTime() + ms, work);
}

/** Each step's timeout, cut to what is left of the current deadline. */
function clamp(timeoutMs: number | undefined): number {
  const wanted = timeoutMs ?? GIT_TIMEOUT_MS;
  const deadline = deadlines.getStore();
  if (deadline === undefined) return wanted;
  const remaining = deadline - now().getTime();
  if (remaining <= 0) {
    throw new GitError('git-failed', 'the proposal work did not finish in time');
  }
  return Math.min(wanted, remaining);
}

/** Git plumbing whose every step stops at the current deadline. */
export function bounded(git: GitPlumbing): GitPlumbing {
  return {
    run: (cwd, args, options = {}) => {
      try {
        return git.run(cwd, args, { ...options, timeoutMs: clamp(options.timeoutMs) });
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    toFile: (cwd, args, file, options) => {
      try {
        return git.toFile(cwd, args, file, { ...options, timeoutMs: clamp(options.timeoutMs) });
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}
