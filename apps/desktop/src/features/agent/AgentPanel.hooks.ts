import type { ModelDescriptor, PermissionDecision, PermissionMode } from '@frisket/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  canResume,
  type CommandRequest,
  type PermissionBlock,
  type SessionView,
  type Turn,
  type TurnAttachment,
} from '../../lib/session-state.ts';
import { segmentsFromTranscript, type StoredSegment } from '../../lib/transcript-history.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import type { SidecarStatus } from '../../lib/sidecar-status.ts';
import { useSessions } from '../../lib/use-sessions.ts';
import { useSettings } from '../../lib/use-settings.ts';
import { waitingRequests } from './announce.ts';
import {
  AGENT_PROVIDER,
  defaultModelId,
  useCanSwitchModel,
  useModelList,
} from './ModelPicker.hooks.ts';
import { modelOfTurn } from './model-switches.ts';
import { AGENT_SYSTEM_PROMPT } from './next-prompts.ts';

/** Shown next to a picker that cannot change in a started chat. */
export const MODEL_FIXED_NOTE = 'This provider keeps one model per chat';
/** Shown while a turn runs on the model it started with and another one is picked. */
export const MODEL_NEXT_NOTE = 'Used from your next message';

const NO_MODELS: readonly ModelDescriptor[] = [];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The turns of one session in a conversation; a resumed session starts a new segment. */
export interface ChatSegment {
  readonly sessionId: string;
  readonly turns: readonly Turn[];
  readonly resumed: boolean;
  /** The agent remembers the earlier messages of the conversation. */
  readonly continued?: boolean;
  /** False for a stored conversation, whose turns carry no record of the model they ran on. */
  readonly modelKnown?: boolean;
  /** Text shown where the segment begins, instead of the resumed line. */
  readonly divider?: string | null;
}

export interface ChatPermissions {
  /**
   * Which tool calls ask first in this chat: the composer's choice, else the mode the session
   * started in, else the settings' default. Null while settings still load.
   */
  readonly mode: PermissionMode | null;
  /** Change the chat's mode; an open session switches from its next tool call. */
  readonly onChange: (mode: PermissionMode) => void;
  /** False in the mode that always asks, where no approval outlives its call. */
  readonly allowSession: boolean;
}

export interface AgentChat {
  readonly sidecar: SidecarStatus | null;
  readonly segments: readonly ChatSegment[];
  readonly lastTurn: Turn | null;
  /** A turn runs: the composer offers Stop instead of Send. */
  readonly running: boolean;
  /** A prompt is on its way (session starting or send pending). */
  readonly sending: boolean;
  /** The sidecar restarted under this conversation; it can start again. */
  readonly lost: boolean;
  readonly error: string | null;
  /** The prompt of a start that failed for this folder and was not handed back yet. */
  readonly startFailedPrompt: string | null;
  /** Hands that prompt back once (to the composer); the reason keeps showing. */
  takeStartPrompt: () => string | null;
  readonly models: readonly ModelDescriptor[];
  readonly model: string | null;
  /**
   * The picker's state: `locked` when the provider cannot switch a running conversation (the
   * model is fixed once it starts and New chat frees it), and the `note` that says why, or when
   * a change applies; null when there is nothing to say.
   */
  readonly modelState: { readonly locked: boolean; readonly note: string | null };
  /** Change the model: a running chat uses it from its next message. Failures show as `error`. */
  setModel: (model: string) => void;
  /** The open request that is denied first, if any. */
  readonly openPermission: PermissionBlock | null;
  /** The chat's permission mode and what it allows. */
  readonly permissions: ChatPermissions;
  /** Answer a permission request of the current session; rejects when the sidecar refused. */
  replyPermission: (requestId: string, decision: PermissionDecision) => Promise<void>;
  /**
   * Resolves false when the prompt was refused and belongs back where it was typed. A command
   * about a selected element carries its request; it is never handed to the agent composer.
   */
  /** `startModel` is the model a session started by this send uses (a prompt from Home). */
  send: (
    text: string,
    request?: CommandRequest,
    startModel?: string,
    attachments?: readonly TurnAttachment[],
  ) => Promise<boolean>;
  interrupt: () => void;
  resume: () => void;
  newChat: () => void;
}

/** The provider's models, asked once per panel (never when `enabled` is false). */
function useModels(client: SidecarClient, enabled: boolean): readonly ModelDescriptor[] {
  const list = useModelList(client, enabled);
  return list.status === 'ready' ? list.models : NO_MODELS;
}

/**
 * The project's stored conversation, read once when the panel opens. Sessions the store already
 * holds are left out (their turns are live), so coming back to a running chat never doubles it.
 */
function useStoredHistory(
  client: SidecarClient,
  projectId: string | null,
  live: Readonly<Record<string, SessionView>>,
): readonly StoredSegment[] {
  const [stored, setStored] = useState<{ id: string; segments: readonly StoredSegment[] } | null>(
    null,
  );
  useEffect(() => {
    if (projectId === null) return undefined;
    let current = true;
    client
      .request('transcripts.read', { projectId })
      .then(({ lines }) => {
        if (current) setStored({ id: projectId, segments: segmentsFromTranscript(lines) });
      })
      .catch(() => {
        // No stored conversation to show; the panel then starts empty.
      });
    return () => {
      current = false;
    };
  }, [client, projectId]);
  return useMemo(
    () =>
      stored?.id === projectId
        ? stored.segments.filter((segment) => !(segment.sessionId in live))
        : [],
    [stored, projectId, live],
  );
}

/** The sessions of a conversation, oldest first, following each resume back to the start. */
function chainOf(
  sessions: Readonly<Record<string, SessionView>>,
  sessionId: string | null,
): readonly SessionView[] {
  const chain: SessionView[] = [];
  let id = sessionId;
  while (id !== null) {
    const session = sessions[id];
    if (session === undefined) break;
    chain.unshift(session);
    id = session.resumedFrom;
  }
  return chain;
}

/**
 * One agent conversation in a project folder: starts the session on the first prompt, sends,
 * stops, starts again after a sidecar restart and begins a new chat. Everything goes through the
 * session store, so the panel never talks to the shell itself. The store keeps each folder's
 * conversation, so leaving the screen mid-turn and coming back finds the running turn again,
 * and another project's folder never sees (or sends to) this one's session.
 */
export function useAgentChat(
  client: SidecarClient,
  cwd: string | null,
  projectId: string | null = null,
  /**
   * False for a part of the screen that only sends (the inspector's command field): it reads no
   * stored history and no model list, and shares the conversation the agent panel shows.
   */
  full = true,
): AgentChat {
  const { state, store } = useSessions(client);
  const { state: settings } = useSettings(client);
  const models = useModels(client, full);
  const sessionId = cwd === null ? null : (state.conversations[cwd] ?? null);
  const starting = cwd !== null && state.pendingStarts[cwd] === true;
  const startFailure = cwd === null ? undefined : state.startFailures[cwd];
  const [startError, setStartError] = useState<string | null>(null);
  // Kept in the store per folder, so the inspector's first command starts with the same model.
  const chosenModel = cwd === null ? null : (state.modelChoices[cwd] ?? null);
  const canSwitchModel = useCanSwitchModel(client, full);
  const setChosenModel = useCallback(
    (chosen: string) => {
      if (cwd === null) return;
      setStartError(null);
      store.chooseModel(cwd, chosen).catch((error: unknown) => {
        setStartError(messageOf(error));
      });
    },
    [cwd, store],
  );
  const storedHistory = useStoredHistory(client, full ? projectId : null, state.sessions);
  // After New chat the stored conversation is hidden and the next session starts a new one. The
  // store keeps that per folder, so leaving before the first prompt does not undo it.
  const startedOver = cwd !== null && state.startedOver[cwd] === true;

  const chain = useMemo(
    () =>
      // Only sessions working in this folder: a conversation never crosses into another project.
      chainOf(state.sessions, sessionId).filter((session) => session.startParams.cwd === cwd),
    [state.sessions, sessionId, cwd],
  );
  const current = chain.at(-1) ?? null;
  const segments = useMemo(
    () => [
      ...(startedOver
        ? []
        : storedHistory.map((segment) => ({ ...segment, resumed: false, modelKnown: false }))),
      ...chain.map((session) => ({
        sessionId: session.sessionId,
        turns: session.turns,
        resumed: session.resumedFrom !== null,
        continued: session.continued,
      })),
    ],
    [chain, storedHistory, startedOver],
  );
  const lastTurn = current?.turns.at(-1) ?? chain.at(-2)?.turns.at(-1) ?? null;

  const defaultModel = defaultModelId(
    settings.status === 'ready' ? settings.settings.defaultModel : null,
    models,
  );
  const model = current?.startParams.model ?? chosenModel ?? defaultModel;
  const modelLocked = current !== null && !canSwitchModel;
  const runningTurn = current?.status === 'running' ? current.turns.at(-1) : undefined;
  const runningModel = runningTurn === undefined ? null : modelOfTurn(runningTurn, models);
  const modelNote = modelLocked
    ? MODEL_FIXED_NOTE
    : runningModel !== null && model !== null && runningModel !== model
      ? MODEL_NEXT_NOTE
      : null;
  const modelState = useMemo(
    () => ({ locked: modelLocked, note: modelNote }),
    [modelLocked, modelNote],
  );
  const permissionMode =
    (cwd === null ? undefined : state.modeChoices[cwd]) ??
    current?.startParams.permissionMode ??
    (settings.status === 'ready' ? settings.settings.permissionMode : null);

  const send = useCallback(
    async (
      text: string,
      request?: CommandRequest,
      startModel?: string,
      attachments?: readonly TurnAttachment[],
    ): Promise<boolean> => {
      if (cwd === null) return false;
      setStartError(null);
      let id = current !== null && current.status !== 'closed' ? current.sessionId : null;
      if (id === null) {
        const useModel = startModel ?? model;
        // A model picked before the project existed is the folder's choice from here on.
        if (startModel !== undefined) void store.chooseModel(cwd, startModel);
        try {
          // After a restart the next prompt continues the same conversation on a new session.
          // A failure keeps the prompt in the store; it goes back to the composer only when that
          // is empty (useReturnedStartPrompt), and the next start for this folder clears it.
          id = await store.startConversation(
            cwd,
            () =>
              current !== null && canResume(current)
                ? store.resume(current.sessionId)
                : store.start({
                    providerId: AGENT_PROVIDER,
                    cwd,
                    systemPrompt: AGENT_SYSTEM_PROMPT,
                    ...(projectId === null ? {} : { projectId }),
                    ...(projectId !== null && startedOver ? { fresh: true } : {}),
                    ...(useModel === null ? {} : { model: useModel }),
                    ...(permissionMode === null ? {} : { permissionMode }),
                  }),
            // A command keeps its own draft; only the composer's prompt is handed back.
            request === undefined ? text : undefined,
          );
        } catch {
          // The store keeps the reason and the prompt for this folder and hands them to the panel
          // showing it (useReturnedStartPrompt), so the caller has nothing to give back.
          return request === undefined;
        }
      }
      try {
        await store.send(id, text, request, attachments);
        return true;
      } catch {
        // The store keeps the reason on the session as sendError.
        return false;
      }
    },
    [cwd, current, model, permissionMode, projectId, startedOver, store],
  );

  const setPermissionMode = useCallback(
    (mode: PermissionMode) => {
      if (cwd === null) return;
      store.chooseMode(cwd, mode).catch((error: unknown) => {
        setStartError(messageOf(error));
      });
    },
    [cwd, store],
  );

  // The request that times out first, for the panel's one reminder before the deadline.
  const openPermission = useMemo(
    () => waitingRequests(current?.turns.at(-1))[0] ?? null,
    [current],
  );

  const replyPermission = useCallback(
    async (requestId: string, decision: PermissionDecision) => {
      if (current === null) throw new Error('the conversation has no session');
      await store.replyPermission(current.sessionId, requestId, decision);
    },
    [current, store],
  );

  const permissions = useMemo(
    () => ({
      mode: permissionMode,
      onChange: setPermissionMode,
      // Offered only once the chat's mode keeps approvals: never while settings still load.
      allowSession: permissionMode !== null && permissionMode !== 'always-ask',
    }),
    [permissionMode, setPermissionMode],
  );

  const takeStartPrompt = useCallback(
    () => (cwd === null ? null : store.takeStartPrompt(cwd)),
    [cwd, store],
  );

  const interrupt = useCallback(() => {
    if (current === null) return;
    store.interrupt(current.sessionId).catch((error: unknown) => {
      setStartError(messageOf(error));
    });
  }, [current, store]);

  const resume = useCallback(() => {
    if (current === null) return;
    setStartError(null);
    const folder = current.startParams.cwd;
    store
      .resume(current.sessionId)
      .then((id) => {
        store.setConversation(folder, id);
      })
      .catch((error: unknown) => {
        setStartError(messageOf(error));
      });
  }, [current, store]);

  const newChat = useCallback(() => {
    if (current !== null && current.status !== 'closed') {
      store.close(current.sessionId).catch(() => {
        // Closed in the store either way; nothing to show for a session already gone.
      });
    }
    if (cwd !== null) {
      store.setConversation(cwd, null);
      // A new chat starts in the settings' default mode again.
      void store.chooseMode(cwd, null);
      store.clearStartFailure(cwd);
      store.startOver(cwd);
    }
    setStartError(null);
  }, [current, cwd, store]);

  return {
    sidecar: state.sidecar,
    segments,
    lastTurn,
    running: current?.status === 'running',
    sending: starting || current?.status === 'sending',
    lost: current !== null && canResume(current),
    error: startFailure?.message ?? startError ?? current?.sendError ?? null,
    startFailedPrompt: startFailure?.prompt ?? null,
    takeStartPrompt,
    models,
    model,
    modelState,
    setModel: setChosenModel,
    openPermission,
    permissions,
    replyPermission,
    send,
    interrupt,
    resume,
    newChat,
  };
}

/** The composer's draft and its textarea, so a suggested prompt can fill it and take focus. */
export function useComposerDraft(): {
  draft: string;
  setDraft: (text: string) => void;
  fieldRef: React.RefObject<HTMLTextAreaElement | null>;
  fill: (text: string) => void;
} {
  const [draft, setDraft] = useState('');
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const fill = useCallback((text: string) => {
    setDraft(text);
    fieldRef.current?.focus();
  }, []);
  return { draft, setDraft, fieldRef, fill };
}

/** Which collapsible groups are open, by key. */
export function useOpenSet(): { isOpen: (key: string) => boolean; toggle: (key: string) => void } {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((key: string) => {
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const isOpen = useCallback((key: string) => open.has(key), [open]);
  return { isOpen, toggle };
}

/**
 * Keeps a scrolling list pinned to its end while new content arrives, unless the person
 * scrolled up to read; then it stays where they are.
 */
export function useStickToBottom(content: unknown): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const onScroll = () => {
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
    };
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      element.removeEventListener('scroll', onScroll);
    };
  }, []);
  useEffect(() => {
    const element = ref.current;
    if (element !== null && pinned.current) element.scrollTop = element.scrollHeight;
  }, [content]);
  return ref;
}
