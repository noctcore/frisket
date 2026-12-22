import { ArrowUpRight, CircleAlert, Plus, RotateCw } from 'lucide-react';

import { Button, IconButton, Panel } from '../../components/index.ts';
import type { CommandRequest, Turn, TurnAttachment } from '../../lib/session-state.ts';
import type { SidecarClient } from '../../lib/sidecar-client.ts';
import {
  type ChatSegment,
  MODEL_NEXT_NOTE,
  useAgentChat,
  useComposerDraft,
  useOpenSet,
} from './AgentPanel.hooks.ts';
import { useAttachments } from '../attachments/Attachments.hooks.ts';
import { useStickToBottom } from './ScrollToLatest.hooks.ts';
import { ScrollToLatest } from './ScrollToLatest.tsx';
import { useReturnedStartPrompt } from './StartPrompt.hooks.ts';
import { useFirstMessage } from './FirstMessage.hooks.ts';
import { announcementFor } from './announce.ts';
import { Composer } from './Composer.tsx';
import { useLastCall } from './PermissionCard.hooks.ts';
import { folderName } from './permission-copy.ts';
import { switchedModels } from './model-switches.ts';
import { TurnView, type TurnViewProps } from './TurnView.tsx';
import { type PlacedNotes, placeNotes } from '../proposals/notes.ts';
import { PendingProposal, ProposalNotes } from '../proposals/ProposalChat.tsx';
import { useProposals } from '../proposals/Proposals.hooks.ts';
import { resendable } from './resend.ts';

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
  /** Opens the waiting proposal for review (the Design stage's proposal panel). */
  readonly onReviewProposal?: () => void;
  readonly className?: string;
}

const ERROR_ID = 'agent-error';
const PENDING_ID = 'agent-pending-proposal';

/** Prompts offered before the first message; choosing one fills the composer for editing. */
const STARTERS = [
  'Check the contrast on every page',
  'Make the hero work better on phones',
  'Explain how this site is put together',
];

interface SegmentTurnProps extends Omit<TurnViewProps, 'turn' | 'turnKey' | 'latest'> {
  readonly latestTurn: Turn | null;
}

/** A quiet line across the transcript, such as where the chat started again. */
function Divider({ text }: { readonly text: string }) {
  return (
    <p className="flex items-center gap-3 text-xs text-ink-3">
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
      {text}
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
    </p>
  );
}

/** The turns of one session; a resumed session opens with a divider saying it started fresh. */
function SegmentView({
  segment,
  index,
  turnProps,
  notes,
  switches,
}: {
  readonly switches: ReadonlyMap<string, string>;
  readonly segment: ChatSegment;
  readonly index: number;
  readonly turnProps: SegmentTurnProps;
  readonly notes: PlacedNotes['byTurn'];
}) {
  const { latestTurn, ...shared } = turnProps;
  const dividerText =
    segment.divider ??
    (segment.resumed
      ? segment.continued === true
        ? 'Started again'
        : 'Started again, without the earlier messages'
      : null);
  const turns = segment.turns.map((turn) => {
    const turnKey = `${String(index)}:${String(turn.turnId)}`;
    const switched = switches.get(turnKey) ?? null;
    return (
      <div key={turn.turnId} className="flex flex-col gap-3">
        {switched === null ? null : <Divider text={`Switched to ${switched}`} />}
        <TurnView {...shared} turn={turn} turnKey={turnKey} latest={turn === latestTurn} />
        <ProposalNotes notes={notes.get(turnKey) ?? []} />
      </div>
    );
  });
  return (
    <div className="flex flex-col gap-6">
      {dividerText === null ? null : <Divider text={dividerText} />}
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
  onReviewProposal,
  className,
}: AgentPanelProps) {
  const chat = useAgentChat(client, cwd, projectId ?? null);
  const proposals = useProposals(client, projectId ?? null);
  // A waiting proposal refuses the next request, so the composer keeps the draft but cannot send.
  const waiting = proposals.proposal !== null;
  const showPending = waiting && onReviewProposal !== undefined;
  const describedIds = [
    ...(chat.error === null ? [] : [ERROR_ID]),
    ...(showPending ? [PENDING_ID] : []),
  ];
  const describedBy = describedIds.length === 0 ? {} : { describedBy: describedIds.join(' ') };
  const placedNotes = placeNotes(
    chat.segments.flatMap((segment, index) =>
      segment.turns.map((turn) => ({
        key: `${String(index)}:${String(turn.turnId)}`,
        prompt: turn.prompt,
      })),
    ),
    proposals.notes,
  );
  const { draft, setDraft, fieldRef, fill } = useComposerDraft();
  const attach = useAttachments();
  const { restore: restoreAttachments } = attach;
  // A first message Home sent that the agent refused comes back with its pictures.
  useFirstMessage(projectId, cwd, chat.send, setDraft, restoreAttachments, attach.remember);
  const { isOpen, toggle } = useOpenSet();
  const { ref: scrollRef, atEnd, toEnd } = useStickToBottom(chat.segments);
  // A proposal note (an Apply directly, say) counts as conversation, so it is never hidden.
  const empty =
    chat.segments.every((segment) => segment.turns.length === 0) &&
    placedNotes.trailing.length === 0;
  const latestTurn = chat.lastTurn;
  const lastCall = useLastCall(chat.openPermission?.deadline ?? null);

  useReturnedStartPrompt(chat, draft, setDraft, restoreAttachments);

  const submit = (text: string) => {
    const prompt = text.trim();
    if (prompt.length === 0 || attach.busy) return;
    const pictures = attach.items;
    setDraft('');
    attach.clear();
    void chat.send(prompt, undefined, undefined, pictures).then((accepted) => {
      // A refused prompt comes back to the composer so nothing typed is lost.
      if (accepted) return;
      setDraft(prompt);
      attach.restore(pictures);
    });
  };

  // Try again sends the failed turn again, with its selection and pictures. The composer is not
  // touched: what is typed or attached there stays, and is not part of the resend.
  const retry = (
    text: string,
    request: CommandRequest | null,
    attachments: readonly TurnAttachment[],
  ) => {
    const again = attachments.filter((attachment) => attachment.image !== null);
    void chat.send(text, request === null ? undefined : resendable(request), undefined, again);
  };

  const switches = switchedModels(chat.segments, chat.models);
  const conversation = chat.segments.map((segment, segmentIndex) => (
    <SegmentView
      key={segment.sessionId}
      segment={segment}
      index={segmentIndex}
      notes={placedNotes.byTurn}
      switches={switches}
      turnProps={{
        cwd,
        latestTurn,
        isOpen,
        onToggle: toggle,
        onSuggest: fill,
        onRetry: retry,
        retryDisabled: chat.running || chat.sending,
        permission: {
          allowSession: chat.permissions.allowSession,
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
      <span className="min-w-0 wrap-anywhere">{prompt}</span>
    </button>
  ));

  // Even turns get a trailing no-break space, so the same words twice are still read twice.
  const turnAnnouncement =
    latestTurn === null
      ? ''
      : `${announcementFor(latestTurn, lastCall)}${latestTurn.turnId % 2 === 0 ? ' ' : ''}`;
  // A model picked during a turn is read once, here, since the note beside the chip is not live.
  const announcement =
    chat.modelState.note === MODEL_NEXT_NOTE
      ? `${MODEL_NEXT_NOTE}. ${turnAnnouncement}`
      : turnAnnouncement;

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
          <div className="flex flex-col gap-6">
            {conversation}
            <ProposalNotes notes={placedNotes.trailing} />
            <ScrollToLatest atEnd={atEnd} onClick={toEnd} />
          </div>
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
        {proposals.proposal === null || onReviewProposal === undefined ? null : (
          <PendingProposal
            id={PENDING_ID}
            proposal={proposals.proposal}
            onReview={onReviewProposal}
          />
        )}
        {chat.error === null ? null : (
          <p id={ERROR_ID} className="flex items-start gap-1.5 text-sm text-fail">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{chat.error}</span>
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
          status={{
            running: chat.running,
            blocked: cwd === null || chat.sending || waiting,
            sending: chat.sending,
          }}
          placeholder={
            waiting
              ? 'Apply or discard the proposal to send'
              : chat.running
                ? 'Draft your next request'
                : 'Ask for a change to this site'
          }
          modelChoice={{
            models: chat.models,
            model: chat.model,
            locked: chat.modelState.locked,
            note: chat.modelState.note,
            onChange: chat.setModel,
          }}
          modeChoice={chat.permissions}
          attach={attach}
          {...describedBy}
        />
      </div>
      <p aria-live="polite" aria-atomic="true" className="sr-only" data-testid="agent-announcer">
        {announcement}
      </p>
    </Panel>
  );
}
