import { ArrowUpRight, CircleAlert, Plus, RotateCw } from 'lucide-react';

import { Button, IconButton, Panel } from '../../components/index.ts';
import type { Turn } from '../../lib/session-state.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import {
  type ChatSegment,
  useAgentChat,
  useComposerDraft,
  useOpenSet,
  useStickToBottom,
} from './AgentPanel.hooks.ts';
import { useReturnedStartPrompt } from './StartPrompt.hooks.ts';
import { useFirstMessage } from './FirstMessage.hooks.ts';
import { announcementFor } from './announce.ts';
import { Composer } from './Composer.tsx';
import { useSecondsLeft } from './PermissionCard.hooks.ts';
import { folderName } from './permission-copy.ts';
import { TurnView, type TurnViewProps } from './TurnView.tsx';

export interface AgentPanelProps {
  readonly client: SidecarClient;
  /** The project folder the agent works in; null until the project's folder is known. */
  readonly cwd: string | null;
  /** Why the project's folder could not be opened, shown in place of the conversation. */
  readonly folderProblem?: string | null;
  /**
   * The project this panel belongs to: its conversation is kept and shown again when it reopens,
   * and a first message waiting for it is sent once the folder is open.
   */
  readonly projectId?: string;
  readonly className?: string;
}

const ERROR_ID = 'agent-error';

/** Prompts offered before the first message; choosing one fills the composer for editing. */
const STARTERS = [
  'Check the contrast on every page',
  'Make the hero work better on phones',
  'Explain how this site is put together',
];

interface SegmentTurnProps extends Omit<TurnViewProps, 'turn' | 'turnKey' | 'latest'> {
  readonly latestTurn: Turn | null;
}

/** The turns of one session; a resumed session opens with a divider saying it started fresh. */
function SegmentView({
  segment,
  index,
  turnProps,
}: {
  readonly segment: ChatSegment;
  readonly index: number;
  readonly turnProps: SegmentTurnProps;
}) {
  const { latestTurn, ...shared } = turnProps;
  const dividerText =
    segment.divider ??
    (segment.resumed
      ? segment.continued === true
        ? 'Started again'
        : 'Started again, without the earlier messages'
      : null);
  const turns = segment.turns.map((turn) => (
    <TurnView
      key={turn.turnId}
      {...shared}
      turn={turn}
      turnKey={`${String(index)}:${String(turn.turnId)}`}
      latest={turn === latestTurn}
    />
  ));
  return (
    <div className="flex flex-col gap-6">
      {dividerText === null ? null : (
        <p className="flex items-center gap-3 text-xs text-ink-3">
          <span aria-hidden="true" className="h-px flex-1 bg-line" />
          {dividerText}
          <span aria-hidden="true" className="h-px flex-1 bg-line" />
        </p>
      )}
      {turns}
    </div>
  );
}

/**
 * The agent panel: the conversation with the agent about this project, streamed from the
 * session store, and the composer. One polite live region reads each turn's outcome once (the
 * whole reply when it is done), so streamed chunks and old messages are never read out; the
 * chips and counts in the transcript are static and carry no live role of their own.
 */
export function AgentPanel({
  client,
  cwd,
  folderProblem = null,
  projectId,
  className,
}: AgentPanelProps) {
  const chat = useAgentChat(client, cwd, projectId ?? null);
  const { draft, setDraft, fieldRef, fill } = useComposerDraft();
  useFirstMessage(projectId, cwd, chat.send, setDraft);
  const { isOpen, toggle } = useOpenSet();
  const scrollRef = useStickToBottom(chat.segments);
  const empty = chat.segments.every((segment) => segment.turns.length === 0);
  const latestTurn = chat.lastTurn;
  const secondsLeft = useSecondsLeft(chat.openPermission?.deadline ?? null);

  useReturnedStartPrompt(chat, draft, setDraft);

  const submit = (text: string) => {
    const prompt = text.trim();
    if (prompt.length === 0) return;
    setDraft('');
    void chat.send(prompt).then((accepted) => {
      // A refused prompt comes back to the composer so nothing typed is lost.
      if (!accepted) setDraft(prompt);
    });
  };

  const conversation = chat.segments.map((segment, segmentIndex) => (
    <SegmentView
      key={segment.sessionId}
      segment={segment}
      index={segmentIndex}
      turnProps={{
        cwd,
        latestTurn,
        isOpen,
        onToggle: toggle,
        onSuggest: fill,
        onRetry: submit,
        retryDisabled: chat.running || chat.sending,
        permission: {
          secondsLeft,
          allowSession: chat.allowSession,
          onReply: chat.replyPermission,
        },
      }}
    />
  ));

  const starters = STARTERS.map((prompt) => (
    <button
      key={prompt}
      type="button"
      onClick={() => {
        fill(prompt);
      }}
      className="press focus-ring flex min-h-8 items-center gap-2 rounded-ctl px-1 py-1 text-left text-sm text-ink-2 hover:text-ink"
    >
      <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" />
      {prompt}
    </button>
  ));

  // Even turns get a trailing no-break space, so the same words twice are still read twice.
  const announcement =
    latestTurn === null
      ? ''
      : `${announcementFor(latestTurn, secondsLeft)}${latestTurn.turnId % 2 === 0 ? ' ' : ''}`;

  return (
    <Panel
      as="aside"
      title="Agent"
      actions={
        <IconButton
          label="New chat"
          icon={<Plus />}
          size="sm"
          disabled={empty && chat.error === null}
          onClick={() => {
            chat.newChat();
            setDraft('');
          }}
        />
      }
      flush
      className={className}
      bodyClassName="flex min-h-0 flex-1 flex-col"
    >
      <div
        ref={scrollRef}
        role="region"
        aria-label="Conversation"
        // Focusable so the conversation can be scrolled from the keyboard.
        tabIndex={0}
        className="focus-ring min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        {empty ? (
          <div className="flex h-full flex-col justify-end gap-4 pb-1">
            <div className="flex flex-col gap-1">
              <p className="text-md font-medium text-ink">Ask for a change to this site.</p>
              <p className="text-sm text-ink-3">
                {folderProblem !== null ? (
                  `The project folder could not be opened: ${folderProblem}`
                ) : cwd === null ? (
                  'Opening the project folder.'
                ) : (
                  <>
                    It works in <span className="mono text-ink-2">{folderName(cwd)}</span> and lists
                    every step and file it touches.
                  </>
                )}
              </p>
            </div>
            {cwd === null ? null : (
              <nav aria-label="Ways to start" className="-ml-1 flex flex-col items-start">
                {starters}
              </nav>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-6">{conversation}</div>
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-line p-3">
        {chat.lost ? (
          <div className="flex items-center gap-3 rounded-node bg-surface-2 px-3 py-2">
            <p className="min-w-0 flex-1 text-sm text-ink-2">
              The agent restarted. Start again to keep going here.
            </p>
            <Button size="sm" icon={<RotateCw />} onClick={chat.resume}>
              Start again
            </Button>
          </div>
        ) : null}
        {chat.error === null ? null : (
          <p id={ERROR_ID} className="flex items-start gap-1.5 text-sm text-fail">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            {chat.error}
          </p>
        )}
        <Composer
          draft={draft}
          onDraft={setDraft}
          fieldRef={fieldRef}
          onSend={() => {
            submit(draft);
          }}
          onStop={chat.interrupt}
          running={chat.running}
          blocked={cwd === null || chat.sending}
          sending={chat.sending}
          placeholder={chat.running ? 'Draft your next request' : 'Ask for a change to this site'}
          modelChoice={{
            models: chat.models,
            model: chat.model,
            locked: chat.modelLocked,
            onChange: chat.setModel,
          }}
          {...(chat.error === null ? {} : { describedBy: ERROR_ID })}
        />
      </div>
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid="agent-announcer">
        {announcement}
      </p>
    </Panel>
  );
}
