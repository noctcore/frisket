import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import {
  hasHiddenCharacters,
  PERMISSION_PREVIEW_MAX_CHARS,
  PERMISSION_PREVIEW_MAX_PATH,
  type PermissionDecision,
  type PermissionGrantScope,
  type PermissionOutcome,
  type PermissionPreview,
  type SessionEventOf,
} from '@frisket/contracts';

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
  /**
   * What the call would do, for the prompt to show (a shell command, a file's old and new
   * text). Any length: the broker cuts it to the wire caps.
   */
  readonly preview?: PermissionPreview;
  /**
   * What `allow-session` covers for this call (default `tool`). For `exact-command`, `grantKey`
   * is the exact command string: only an identical later call runs without asking.
   */
  readonly grantScope?: PermissionGrantScope;
  readonly grantKey?: string;
}

export type PermissionAnswer =
  { readonly allow: true } | { readonly allow: false; readonly reason: string };

type RequestEvent = SessionEventOf<'permission-request'>;
type RequestDraft = Omit<RequestEvent, 'sessionId' | 'turnId'>;
type ResolvedDraft = Omit<SessionEventOf<'permission-resolved'>, 'sessionId' | 'turnId'>;

/** The turn a request belongs to, as the session sees it. */
export interface PermissionTurn {
  readonly turnId: number;
  readonly signal: AbortSignal;
  /** Sends the request event on the turn's stream. */
  emit(draft: RequestDraft): void;
  /**
   * Records how a request ended on the turn's stream. Called exactly once per emitted request,
   * before the turn's terminal event, even when the turn was interrupted.
   */
  resolved(draft: ResolvedDraft): void;
  /** The request went unanswered for the timeout: the turn must end with this error. */
  fail(error: ProviderError): void;
}

interface Pending {
  readonly turnId: number;
  readonly toolName: string;
  /** The approval an `allow-session` reply adds; null when the call may not get one. */
  readonly grant: string | null;
  readonly settle: (answer: PermissionAnswer, outcome: PermissionOutcome) => void;
}

const MAX_SUMMARY_CHARS = 500;

/** `JSON.stringify` with its real return type: `undefined` and functions have no JSON form. */
const toJson: (value: unknown) => string | undefined = JSON.stringify;

/** A short rendering of a tool input for people to read, never longer than 500 characters. */
export function summarizeInput(input: unknown): string {
  return summarize(input).text;
}

/** The summary, with the full length when it was cut. */
function summarize(input: unknown): { text: string; fullLength?: number } {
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
  return text.length <= MAX_SUMMARY_CHARS
    ? { text }
    : { text: `${text.slice(0, MAX_SUMMARY_CHARS - 3)}...`, fullLength: text.length };
}

function clip(text: string, max: number): { text: string; cut: boolean } {
  return text.length <= max ? { text, cut: false } : { text: text.slice(0, max), cut: true };
}

/** A preview cut to the wire caps, with `truncated` set when anything was cut. */
export function boundPreview(preview: PermissionPreview): PermissionPreview {
  if (preview.kind === 'command') {
    const command = clip(preview.command, PERMISSION_PREVIEW_MAX_CHARS);
    return {
      ...preview,
      command: command.text,
      truncated: preview.truncated || command.cut,
      fullLength: preview.fullLength ?? preview.command.length,
    };
  }
  const path = clip(preview.path, PERMISSION_PREVIEW_MAX_PATH);
  const after = clip(preview.after, PERMISSION_PREVIEW_MAX_CHARS);
  const before =
    preview.before === undefined ? undefined : clip(preview.before, PERMISSION_PREVIEW_MAX_CHARS);
  return {
    kind: 'file-write',
    path: path.text,
    ...(before === undefined ? {} : { before: before.text }),
    after: after.text,
    truncated: preview.truncated || path.cut || after.cut || (before?.cut ?? false),
    fullLength: preview.fullLength ?? preview.after.length + (preview.before?.length ?? 0),
    ...(preview.replaceAll === undefined ? {} : { replaceAll: preview.replaceAll }),
  };
}

/** Folders whose files run as code through git or hold Frisket's own state: never pre-approved. */
const PROTECTED_FOLDERS = new Set(['.git', '.frisket']);

/**
 * A path segment as Windows resolves it: no `:stream` suffix, no trailing dots or spaces, lower
 * case. `.git::$INDEX_ALLOCATION`, `.git.` and `.GIT ` all name `.git` there.
 */
function windowsName(segment: string): string {
  const colon = segment.indexOf(':');
  const base = colon === -1 ? segment : segment.slice(0, colon);
  return base.replace(/[. ]+$/, '').toLowerCase();
}

/** An 8.3 short name such as `GIT~1` or `FRISKE~1`: it could name any folder, so it asks. */
const SHORT_NAME = /~\d+$/;

/**
 * True when `path` may name a `.git` or `.frisket` folder or something inside one, judged by its
 * text the way git judges `.git` on NTFS: per segment, a stream suffix and trailing dots and
 * spaces are dropped before comparing without case, and any 8.3 short name counts. A drive
 * letter (`C:`) is not a segment that can match.
 */
export function isProtectedPath(path: string): boolean {
  return path.split(/[\\/]/).some((segment) => {
    if (/^[a-z]:$/i.test(segment)) return false;
    const name = windowsName(segment);
    return PROTECTED_FOLDERS.has(name) || SHORT_NAME.test(name);
  });
}

/**
 * `path` with links and junctions resolved (`fs.promises.realpath` is the native realpath),
 * through its nearest ancestor that exists; `rest` is the part below it that does not exist yet.
 * Null when nothing on the path exists.
 */
async function realNearest(path: string): Promise<{ real: string; rest: string } | null> {
  let current = path;
  let rest = '';
  for (;;) {
    try {
      return { real: await realpath(current), rest };
    } catch {
      const parent = dirname(current);
      if (parent === current) return null;
      rest = rest === '' ? relative(parent, current) : `${relative(parent, current)}${sep}${rest}`;
      current = parent;
    }
  }
}

const isWithin = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * True when a path reaches into the project's `.git` or `.frisket` folder through a link or
 * junction: its nearest existing ancestor, with links resolved, lies in one of their real paths.
 */
export async function reachesProtectedFolder(
  projectPath: string,
  paths: readonly string[],
): Promise<boolean> {
  if (paths.length === 0) return false;
  const roots = (
    await Promise.all(
      [...PROTECTED_FOLDERS].map((folder) => realNearest(resolve(projectPath, folder))),
    )
  ).flatMap((found) => (found?.rest === '' ? [found.real] : []));
  if (roots.length === 0) return false;
  for (const path of paths) {
    const found = await realNearest(resolve(projectPath, path));
    if (found === null) continue;
    const real = found.rest === '' ? found.real : resolve(found.real, found.rest);
    if (roots.some((root) => isWithin(root, real))) return true;
  }
  return false;
}

/** The text a person must read before approving: the command, or the path a file tool writes. */
function previewTexts(preview: PermissionPreview | undefined): string[] {
  if (preview === undefined) return [];
  return preview.kind === 'command' ? [preview.command] : [preview.path];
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
 * or the session closed. Approvals for the session are narrow: a shell approval covers only the
 * identical command; any call touching a `.git` or `.frisket` folder always asks; a call whose
 * preview is cut or has hidden characters gets no session approval. They are forgotten on
 * `clear`.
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
    return this.decide(turn, request);
  }

  private async decide(
    turn: PermissionTurn,
    request: PermissionRequest,
  ): Promise<PermissionAnswer> {
    const paths = request.paths ?? [];
    const touchesProtected =
      paths.some(isProtectedPath) || (await reachesProtectedFolder(this.projectPath, paths));
    if (turn.signal.aborted || request.signal?.aborted === true) {
      return deny('the turn was interrupted');
    }
    const scope = request.grantScope ?? 'tool';
    const preview = request.preview === undefined ? undefined : boundPreview(request.preview);
    // A path that does not read as what it is never rides on an earlier approval.
    const unreadablePath = paths.some(hasHiddenCharacters);
    const grant = touchesProtected || unreadablePath ? null : this.grantKey(request, scope);
    if (grant !== null && this.allowed.has(grant)) {
      return { allow: true };
    }
    // A session approval needs the whole, plainly readable call in front of the person.
    const canAllowSession =
      grant !== null &&
      preview?.truncated !== true &&
      !previewTexts(preview).some(hasHiddenCharacters) &&
      // An exact command is approved only when the person saw that command in full.
      (scope !== 'exact-command' || preview?.kind === 'command');
    this.counter += 1;
    const requestId = `perm-${String(this.counter)}`;
    return new Promise<PermissionAnswer>((done) => {
      const cleanups: (() => void)[] = [];
      const settle = (answer: PermissionAnswer, outcome: PermissionOutcome): void => {
        if (!this.pending.delete(requestId)) return;
        for (const cleanup of cleanups) cleanup();
        turn.resolved({ type: 'permission-resolved', requestId, outcome });
        done(answer);
      };
      this.pending.set(requestId, {
        turnId: turn.turnId,
        toolName: request.toolName,
        grant: canAllowSession ? grant : null,
        settle,
      });

      const timer = setTimeout(() => {
        settle(deny('the permission request timed out'), 'timed-out');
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
          settle(deny('the turn was interrupted'), 'cancelled');
        };
        signal.addEventListener('abort', onAbort, { once: true });
        cleanups.push(() => {
          signal.removeEventListener('abort', onAbort);
        });
      }

      const summary = summarize(request.input);
      turn.emit({
        type: 'permission-request',
        requestId,
        toolName: request.toolName,
        inputSummary: summary.text,
        ...(summary.fullLength === undefined ? {} : { inputSummaryFullLength: summary.fullLength }),
        projectPath: this.projectPath,
        timeoutMs: this.timeoutMs,
        ...(preview === undefined ? {} : { preview }),
        grantScope: scope,
        canAllowSession,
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
      pending.settle(deny(reason ?? 'denied'), 'deny');
      return;
    }
    // A call that may not get a session approval is allowed once, whatever the reply asked for.
    if (decision === 'allow-session' && pending.grant !== null) {
      this.allowed.add(pending.grant);
      pending.settle({ allow: true }, 'allow-session');
      return;
    }
    pending.settle({ allow: true }, 'allow-once');
  }

  /** Forget the session-wide approvals, so every later call asks again. */
  forgetApprovals(): void {
    this.allowed.clear();
  }

  /** Deny whatever a finished turn still has open. */
  denyTurn(turnId: number, reason: string): void {
    for (const pending of [...this.pending.values()]) {
      if (pending.turnId === turnId) pending.settle(deny(reason), 'cancelled');
    }
  }

  /** Deny every open request and forget the session's approvals. */
  clear(reason: string): void {
    for (const pending of [...this.pending.values()]) pending.settle(deny(reason), 'cancelled');
    this.forgetApprovals();
  }

  /** Bash approvals are per exact command string; file and other tools per tool and folder. */
  private grantKey(request: PermissionRequest, scope: PermissionGrantScope): string | null {
    const base = `${request.toolName}\u0000${this.projectPath}\u0000${scope}`;
    if (scope !== 'exact-command') return base;
    return request.grantKey === undefined ? null : `${base}\u0000${request.grantKey}`;
  }
}

function deny(reason: string): PermissionAnswer {
  return { allow: false, reason };
}
