import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import {
  hasHiddenCharacters,
  PERMISSION_PREVIEW_MAX_CHARS,
  PERMISSION_PREVIEW_MAX_PATH,
  type PermissionDecision,
  type PermissionGrantScope,
  type PermissionMode,
  type PermissionOutcome,
  type PermissionPreview,
  type SessionEventOf,
} from '@frisket/contracts';

import { ProviderError } from './errors.ts';
import { type PermissionAction, runsWithoutAsking } from './permission-policy.ts';
import {
  isInsideFolder,
  isProtectedPath,
  isToolingPath,
  PROTECTED_FOLDERS,
} from './project-paths.ts';
import { shellPaths } from './shell-scope.ts';

export { isInsideFolder, isProtectedPath } from './project-paths.ts';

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
  /**
   * What the call does, so the session's permission mode can let it run without asking. Left
   * out, the call counts as `other`: it runs unasked only in `dont-ask`.
   */
  readonly action?: PermissionAction;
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

/** Resolves links and junctions; injectable so tests can stall or fail it. */
export type RealPath = (path: string) => Promise<string>;

/** How long the link check may take before the call is treated as touching .git (it asks). */
export const LINK_CHECK_MS = 2_000;

/** Errors that mean "this part of the path does not exist yet", so the check climbs to its parent. */
const MISSING: ReadonlySet<unknown> = new Set(['ENOENT', 'ENOTDIR']);

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;

/**
 * `path` with links and junctions resolved (`fs.promises.realpath` is the native realpath),
 * through its nearest ancestor that exists; `rest` is the part below it that does not exist yet.
 * Null when nothing on the path exists. Any error other than a missing part (a link loop, no
 * access, too many open files, an I/O error) is thrown: the caller cannot tell, so it asks.
 */
async function realNearest(
  path: string,
  realPath: RealPath,
): Promise<{ real: string; rest: string } | null> {
  let current = path;
  let rest = '';
  for (;;) {
    try {
      return { real: await realPath(current), rest };
    } catch (error) {
      if (!MISSING.has(errorCode(error))) throw error;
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

async function linksIntoProtected(
  projectPath: string,
  paths: readonly string[],
  realPath: RealPath,
): Promise<boolean> {
  const roots = (
    await Promise.all(
      [...PROTECTED_FOLDERS].map((folder) => realNearest(resolve(projectPath, folder), realPath)),
    )
  ).flatMap((found) => (found?.rest === '' ? [found.real] : []));
  if (roots.length === 0) return false;
  for (const path of paths) {
    const found = await realNearest(resolve(projectPath, path), realPath);
    if (found === null) continue;
    const real = found.rest === '' ? found.real : resolve(found.real, found.rest);
    if (roots.some((root) => isWithin(root, real))) return true;
  }
  return false;
}

/** `check`, or `fallback` when it fails or gives no answer within `limitMs`. */
async function withinLimit(
  check: () => Promise<boolean>,
  fallback: boolean,
  limitMs: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((done) => {
    timer = setTimeout(() => {
      done(fallback);
    }, limitMs);
    if (typeof timer === 'object') timer.unref();
  });
  try {
    return await Promise.race([check().catch(() => fallback), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const isLink = (path: string): Promise<boolean> =>
  lstat(path).then(
    (stats) => stats.isSymbolicLink(),
    () => false,
  );

/**
 * Where `path` really leads: links and junctions resolved through its nearest existing
 * ancestor. Null when nothing on the path exists or a missing part is a dangling link, whose
 * target a write would create wherever it points.
 */
async function realTarget(path: string, realPath: RealPath): Promise<string | null> {
  let current = path;
  const rest: string[] = [];
  for (;;) {
    try {
      return resolve(await realPath(current), ...rest);
    } catch (error) {
      if (!MISSING.has(errorCode(error))) throw error;
      if (await isLink(current)) return null;
      const parent = dirname(current);
      if (parent === current) return null;
      rest.unshift(basename(current));
      current = parent;
    }
  }
}

async function allResolveInside(
  projectPath: string,
  paths: readonly string[],
  realPath: RealPath,
): Promise<boolean> {
  const root = await realTarget(resolve(projectPath), realPath);
  if (root === null) return false;
  for (const path of paths) {
    const real = await realTarget(resolve(projectPath, path), realPath);
    if (real === null || !isWithin(root, real) || isProtectedPath(real, root)) return false;
  }
  return true;
}

async function anyRealTooling(
  projectPath: string,
  paths: readonly string[],
  realPath: RealPath,
): Promise<boolean> {
  const root = await realTarget(resolve(projectPath), realPath);
  if (root === null) return true;
  for (const path of paths) {
    const real = await realTarget(resolve(projectPath, path), realPath);
    if (real === null || isToolingPath(real, root)) return true;
  }
  return false;
}

/**
 * True when a path names a file the dev server or the package tooling runs (see
 * `isToolingPath`), by its text or, followed through links, by where it really leads. True as
 * well when the check cannot answer within `limitMs`, so the call asks.
 */
export function reachesToolingFile(
  projectPath: string,
  paths: readonly string[],
  realPath: RealPath = realpath,
  limitMs = LINK_CHECK_MS,
): Promise<boolean> {
  if (paths.length === 0) return Promise.resolve(false);
  if (paths.some((path) => isToolingPath(path, projectPath))) return Promise.resolve(true);
  return withinLimit(() => anyRealTooling(projectPath, paths, realPath), true, limitMs);
}

/**
 * True when every path, followed through links and junctions, really lies inside the project's
 * real folder and outside its `.git` and `.frisket`. False when one leads outside or into them, is a dangling link, or the check cannot answer (an
 * error other than a missing part, or no answer within `limitMs`), so the call asks.
 */
export function resolvesInsideProject(
  projectPath: string,
  paths: readonly string[],
  realPath: RealPath = realpath,
  limitMs = LINK_CHECK_MS,
): Promise<boolean> {
  if (paths.length === 0) return Promise.resolve(true);
  return withinLimit(() => allResolveInside(projectPath, paths, realPath), false, limitMs);
}

/**
 * True when a path reaches into the project's `.git` or `.frisket` folder through a link or
 * junction: its nearest existing ancestor, with links resolved, lies in one of their real paths.
 * When the check cannot answer (an error other than a missing part, or no answer within
 * `limitMs`, say a link to a hung mount) it returns true, so the call asks.
 */
export function reachesProtectedFolder(
  projectPath: string,
  paths: readonly string[],
  realPath: RealPath = realpath,
  limitMs = LINK_CHECK_MS,
): Promise<boolean> {
  if (paths.length === 0) return Promise.resolve(false);
  return withinLimit(() => linksIntoProtected(projectPath, paths, realPath), true, limitMs);
}

/** The text a person must read before approving: the command, or the path a file tool writes. */
function previewTexts(preview: PermissionPreview | undefined): string[] {
  if (preview === undefined) return [];
  return preview.kind === 'command' ? [preview.command] : [preview.path];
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
  private readonly realPath: RealPath;
  /** Requests still running the link check, before they are pending: a close or a finished turn cancels them. */
  private readonly checking = new Set<{ readonly turnId: number; cancelled: string | null }>();
  private currentMode: PermissionMode;

  constructor(
    projectPath: string,
    timeoutMs: number,
    realPath: RealPath = realpath,
    mode: PermissionMode = 'ask-before-shell',
  ) {
    this.projectPath = projectPath;
    this.timeoutMs = timeoutMs;
    this.realPath = realPath;
    this.currentMode = mode;
  }

  /** The permission mode the next request is judged by. */
  get mode(): PermissionMode {
    return this.currentMode;
  }

  /**
   * Change the mode from the next request on. A request already waiting keeps waiting for its
   * answer. Switching to `always-ask` forgets the session's approvals.
   */
  setMode(mode: PermissionMode): void {
    this.currentMode = mode;
    if (mode === 'always-ask') this.forgetApprovals();
  }

  request(turn: PermissionTurn, request: PermissionRequest): Promise<PermissionAnswer> {
    if (turn.signal.aborted || request.signal?.aborted === true) {
      return Promise.resolve(deny('the turn was interrupted'));
    }
    // Read once: a switch while the link check runs must not judge the call by a mode that
    // never saw its paths.
    const mode = this.currentMode;
    // Only the mode that never asks lets a call reach outside the project folder.
    const outside = request.paths?.find((path) => !isInsideFolder(this.projectPath, path));
    if (outside !== undefined && mode !== 'dont-ask') {
      return Promise.resolve(deny(`${outside} is outside the project folder`));
    }
    return this.decide(turn, request, mode);
  }

  /** The paths a shell command names, for `trust-project` to follow before it runs unasked. */
  private commandPaths(request: PermissionRequest): string[] {
    const preview = request.preview;
    if (request.action !== 'run-command' || preview?.kind !== 'command') return [];
    return shellPaths(preview.command, this.projectPath) ?? [];
  }

  /**
   * True when `mode` lets the call run without asking. Outside `dont-ask` a file the tooling runs
   * always asks, and in `trust-project` a command's paths must also stay inside once followed.
   */
  private runsUnasked(
    mode: PermissionMode,
    request: PermissionRequest,
    paths: readonly string[],
    found: { readonly tooling: boolean; readonly commandInside: boolean },
  ): boolean {
    if (mode === 'dont-ask') return true;
    if (found.tooling) return false;
    if (mode === 'trust-project' && request.action === 'run-command' && !found.commandInside) {
      return false;
    }
    return runsWithoutAsking(mode, { ...request, paths }, this.projectPath);
  }

  private async decide(
    turn: PermissionTurn,
    request: PermissionRequest,
    mode: PermissionMode,
  ): Promise<PermissionAnswer> {
    const paths = request.paths ?? [];
    const commandPaths = this.commandPaths(request);
    const check = { turnId: turn.turnId, cancelled: null as string | null };
    this.checking.add(check);
    let touchesProtected: boolean;
    let found: { tooling: boolean; commandInside: boolean };
    try {
      const inside = paths.filter((path) => isInsideFolder(this.projectPath, path));
      // The three checks run side by side, so the whole wait stays within one link check cap.
      const [linksProtected, tooling, commandInside] = await Promise.all([
        reachesProtectedFolder(this.projectPath, paths, this.realPath),
        reachesToolingFile(this.projectPath, [...inside, ...commandPaths], this.realPath),
        // A command's paths are read as words; followed through links they must stay inside too.
        resolvesInsideProject(this.projectPath, commandPaths, this.realPath),
      ]);
      // Judged by text only inside the project: outside it (dont-ask) a folder named `.git` or a
      // short name belongs to someone else, and links into this project are caught above.
      touchesProtected =
        linksProtected || inside.some((path) => isProtectedPath(path, this.projectPath));
      found = { tooling, commandInside };
    } finally {
      this.checking.delete(check);
    }
    // The world may have moved on during the check: never ask for a turn that is gone.
    if (check.cancelled !== null) return deny(check.cancelled);
    if (turn.signal.aborted || request.signal?.aborted === true) {
      return deny('the turn was interrupted');
    }
    // The mode may have changed during the check: the call is judged by both, the stricter wins.
    const now = this.currentMode;
    const outside = paths.find((path) => !isInsideFolder(this.projectPath, path));
    if (outside !== undefined && now !== 'dont-ask') {
      return deny(`${outside} is outside the project folder`);
    }
    // The session's mode may let the call run without asking; never one that touches .git or
    // .frisket, which asks in every mode.
    if (
      !touchesProtected &&
      this.runsUnasked(mode, request, paths, found) &&
      this.runsUnasked(now, request, paths, found)
    ) {
      return { allow: true };
    }
    const scope = request.grantScope ?? 'tool';
    const preview = request.preview === undefined ? undefined : boundPreview(request.preview);
    // A path that does not read as what it is never rides on an earlier approval.
    const unreadablePath = paths.some(hasHiddenCharacters);
    // A tooling file asks every time outside dont-ask: no session approval covers it.
    const grant =
      touchesProtected || unreadablePath || found.tooling ? null : this.grantKey(request, scope);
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
    // A call that may not get a session approval is allowed once, whatever the reply asked for,
    // and so is every call while the session is in the mode that always asks.
    if (
      decision === 'allow-session' &&
      pending.grant !== null &&
      this.currentMode !== 'always-ask'
    ) {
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
    for (const check of this.checking) if (check.turnId === turnId) check.cancelled = reason;
    for (const pending of [...this.pending.values()]) {
      if (pending.turnId === turnId) pending.settle(deny(reason), 'cancelled');
    }
  }

  /** Deny every open request and forget the session's approvals. */
  clear(reason: string): void {
    for (const check of this.checking) check.cancelled = reason;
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
