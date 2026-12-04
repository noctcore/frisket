import { isAbsolute, relative, resolve, sep } from 'node:path';

import type { PermissionDecision, SessionEventOf } from '@frisket/contracts';

import { ProviderError } from './errors.ts';

/** What a provider asks before a tool call that needs approval. */
export interface PermissionRequest {
  readonly toolName: string;
  /** The tool input. Only a bounded summary of it goes on the wire. */
  readonly input: unknown;
  /**
   * Paths the call would touch, absolute or relative to the project folder. Any path outside the
   * project denies the call without asking, whatever the session has allowed.
   */
  readonly paths?: readonly string[];
  /** Cancels the request (denied) when the provider stops waiting for it. */
  readonly signal?: AbortSignal;
}

export type PermissionAnswer =
  { readonly allow: true } | { readonly allow: false; readonly reason: string };

type RequestEvent = SessionEventOf<'permission-request'>;
type RequestDraft = Omit<RequestEvent, 'sessionId' | 'turnId'>;

/** The turn a request belongs to, as the session sees it. */
export interface PermissionTurn {
  readonly turnId: number;
  readonly signal: AbortSignal;
  /** Sends the request event on the turn's stream. */
  emit(draft: RequestDraft): void;
  /** The request went unanswered for the timeout: the turn must end with this error. */
  fail(error: ProviderError): void;
}

interface Pending {
  readonly turnId: number;
  readonly toolName: string;
  readonly settle: (answer: PermissionAnswer) => void;
}

const MAX_SUMMARY_CHARS = 500;

/** `JSON.stringify` with its real return type: `undefined` and functions have no JSON form. */
const toJson: (value: unknown) => string | undefined = JSON.stringify;

/** A short rendering of a tool input for people to read, never longer than 500 characters. */
export function summarizeInput(input: unknown): string {
  let text = String(input);
  if (typeof input === 'string') {
    text = input;
  } else {
    try {
      const json = toJson(input);
      if (json !== undefined) text = json;
    } catch {
      // A cyclic or otherwise unserializable input keeps its String() rendering.
    }
  }
  return text.length <= MAX_SUMMARY_CHARS ? text : `${text.slice(0, MAX_SUMMARY_CHARS - 3)}...`;
}

/**
 * True when `path` (absolute, or relative to `root`) is `root` itself or inside it. The check is
 * lexical: a symlink inside `root` that points outside it is not detected. Any path that starts
 * with `~` (`~`, `~/x`, `~\x`, `~user/x`) counts as outside, because the CLI expands it to a home
 * folder while a plain resolve would put it under `root`.
 */
export function isInsideFolder(root: string, path: string): boolean {
  if (path.startsWith('~')) return false;
  const rel = relative(resolve(root), resolve(root, path));
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Holds a session's open permission requests and its session-wide approvals. Every request ends
 * exactly once: answered, timed out, cancelled by the provider, or denied because the turn ended
 * or the session closed. Approvals for the session are keyed by tool and project folder and are
 * forgotten on `clear`.
 */
export class PermissionBroker {
  private readonly pending = new Map<string, Pending>();
  private readonly allowed = new Set<string>();
  private counter = 0;
  private readonly projectPath: string;
  private readonly timeoutMs: number;

  constructor(projectPath: string, timeoutMs: number) {
    this.projectPath = projectPath;
    this.timeoutMs = timeoutMs;
  }

  request(turn: PermissionTurn, request: PermissionRequest): Promise<PermissionAnswer> {
    if (turn.signal.aborted || request.signal?.aborted === true) {
      return Promise.resolve(deny('the turn was interrupted'));
    }
    const outside = request.paths?.find((path) => !isInsideFolder(this.projectPath, path));
    if (outside !== undefined) {
      return Promise.resolve(deny(`${outside} is outside the project folder`));
    }
    if (this.allowed.has(this.grantKey(request.toolName))) {
      return Promise.resolve({ allow: true });
    }
    this.counter += 1;
    const requestId = `perm-${String(this.counter)}`;
    return new Promise<PermissionAnswer>((done) => {
      const cleanups: (() => void)[] = [];
      const settle = (answer: PermissionAnswer): void => {
        if (!this.pending.delete(requestId)) return;
        for (const cleanup of cleanups) cleanup();
        done(answer);
      };
      this.pending.set(requestId, { turnId: turn.turnId, toolName: request.toolName, settle });

      const timer = setTimeout(() => {
        settle(deny('the permission request timed out'));
        turn.fail(
          new ProviderError(
            'permission-timeout',
            `nobody answered the ${request.toolName} permission request within ${String(this.timeoutMs)} ms`,
          ),
        );
      }, this.timeoutMs);
      if (typeof timer === 'object') timer.unref();
      cleanups.push(() => {
        clearTimeout(timer);
      });

      for (const signal of [turn.signal, request.signal]) {
        if (signal === undefined) continue;
        const onAbort = (): void => {
          settle(deny('the turn was interrupted'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        cleanups.push(() => {
          signal.removeEventListener('abort', onAbort);
        });
      }

      turn.emit({
        type: 'permission-request',
        requestId,
        toolName: request.toolName,
        inputSummary: summarizeInput(request.input),
        projectPath: this.projectPath,
      });
    });
  }

  /** Answer an open request. Throws `invalid-input` when no such request is waiting. */
  reply(requestId: string, decision: PermissionDecision, reason?: string): void {
    const pending = this.pending.get(requestId);
    if (pending === undefined) {
      throw new ProviderError('invalid-input', `no open permission request "${requestId}"`);
    }
    if (decision === 'deny') {
      pending.settle(deny(reason ?? 'denied'));
      return;
    }
    if (decision === 'allow-session') this.allowed.add(this.grantKey(pending.toolName));
    pending.settle({ allow: true });
  }

  /** Deny whatever a finished turn still has open. */
  denyTurn(turnId: number, reason: string): void {
    for (const pending of [...this.pending.values()]) {
      if (pending.turnId === turnId) pending.settle(deny(reason));
    }
  }

  /** Deny every open request and forget the session's approvals. */
  clear(reason: string): void {
    for (const pending of [...this.pending.values()]) pending.settle(deny(reason));
    this.allowed.clear();
  }

  private grantKey(toolName: string): string {
    return `${toolName}\u0000${this.projectPath}`;
  }
}

function deny(reason: string): PermissionAnswer {
  return { allow: false, reason };
}
