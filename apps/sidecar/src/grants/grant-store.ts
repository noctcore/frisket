/**
 * Grants: proof that a person picked a path in a native dialog the shell opened. The shell calls
 * the shell-only `grants.issue` with the picked path and hands the webview only the grant id; a
 * method that takes a picked path then accepts the id instead of a path, so script in the webview
 * can never name a folder or an executable on its own. A grant is bound to one kind, lives a few
 * minutes and is used once. Grants live in memory only: a restarted sidecar knows none.
 */
import { randomUUID } from 'node:crypto';

import type { GrantKind } from '@frisket/contracts';

/** How long a grant can be used after the dialog closed. Long enough to type a project name. */
export const GRANT_TTL_MS = 5 * 60 * 1000;

/** At most this many unused grants are kept; issuing more drops the oldest. */
export const MAX_OPEN_GRANTS = 32;

export type GrantProblem = 'unknown' | 'expired' | 'wrong-kind';

const MESSAGES: Record<GrantProblem, string> = {
  unknown: 'This choice is no longer valid (it was used already or Frisket restarted). Pick again.',
  expired: 'This choice expired. Pick again.',
  'wrong-kind': 'This choice was made for something else. Pick again.',
};

/** A grant id that cannot be used. Becomes a `grant-invalid` wire error; the message has no path. */
export class GrantError extends Error {
  readonly problem: GrantProblem;

  constructor(problem: GrantProblem) {
    super(MESSAGES[problem]);
    this.problem = problem;
    this.name = 'GrantError';
  }
}

export interface IssuedGrant {
  readonly grantId: string;
  readonly expiresAt: string;
}

export interface GrantStore {
  issue(kind: GrantKind, path: string): IssuedGrant;
  /** The granted path, leaving the grant usable (testing a pick before saving it). */
  peek(grantId: string, kind: GrantKind): string;
  /** The granted path; the grant is gone afterwards. A grant of another kind is used up too. */
  consume(grantId: string, kind: GrantKind): string;
}

interface Entry {
  readonly kind: GrantKind;
  readonly path: string;
  readonly expiresAt: number;
}

export interface GrantStoreOptions {
  readonly now: () => Date;
  readonly ttlMs?: number;
  readonly newId?: () => string;
}

export function createGrantStore(options: GrantStoreOptions): GrantStore {
  const ttl = options.ttlMs ?? GRANT_TTL_MS;
  const newId = options.newId ?? randomUUID;
  // Insertion order is issue order, so the first key is the oldest grant.
  const grants = new Map<string, Entry>();

  const dropExpired = (at: number): void => {
    for (const [id, entry] of grants) {
      if (entry.expiresAt <= at) grants.delete(id);
    }
  };

  /** The live entry for `grantId` of `kind`, or the problem. Expired and misused grants go. */
  const check = (grantId: string, kind: GrantKind): Entry => {
    const entry = grants.get(grantId);
    if (entry === undefined) throw new GrantError('unknown');
    if (entry.expiresAt <= options.now().getTime()) {
      grants.delete(grantId);
      throw new GrantError('expired');
    }
    if (entry.kind !== kind) {
      grants.delete(grantId);
      throw new GrantError('wrong-kind');
    }
    return entry;
  };

  return {
    issue(kind, path) {
      const at = options.now().getTime();
      dropExpired(at);
      while (grants.size >= MAX_OPEN_GRANTS) {
        const oldest = grants.keys().next().value;
        if (oldest === undefined) break;
        grants.delete(oldest);
      }
      const grantId = newId();
      const expiresAt = at + ttl;
      grants.set(grantId, { kind, path, expiresAt });
      return { grantId, expiresAt: new Date(expiresAt).toISOString() };
    },
    peek: (grantId, kind) => check(grantId, kind).path,
    consume(grantId, kind) {
      const { path } = check(grantId, kind);
      grants.delete(grantId);
      return path;
    },
  };
}
