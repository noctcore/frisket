import { ArrowUpRight, LoaderCircle, RotateCcw, Square, TriangleAlert, Unplug } from 'lucide-react';

import type { PermissionDecision } from '@frisket/contracts';

import { Button, StatusPill } from '../../components/index.ts';
import {
  type CommandRequest,
  isCommentsRequest,
  type Turn,
  type TurnAttachment,
} from '../../lib/session-state.ts';
import { SentImages } from '../attachments/SentImages.tsx';
import { failureText } from './announce.ts';
import { ChangesPill } from './ChangesPill.tsx';
import { PermissionCard } from './PermissionCard.tsx';
import { CommentChips, SelectionChip } from './SelectionChip.tsx';
import { splitReply } from './next-prompts.ts';
import { groupBlocks } from './steps.ts';
import { StepsGroup } from './StepsGroup.tsx';

/** What a turn's permission cards need from the panel. */
export interface PermissionControls {
  readonly allowSession: boolean;
  readonly onReply: (requestId: string, decision: PermissionDecision) => Promise<void>;
}

export interface TurnViewProps {
  readonly turn: Turn;
  readonly turnKey: string;
  readonly cwd: string | null;
  /** The newest turn of the conversation: only it offers next prompts and Try again. */
  readonly latest: boolean;
  readonly isOpen: (key: string) => boolean;
  readonly onToggle: (key: string) => void;
  readonly onSuggest: (prompt: string) => void;
  /** Sends the prompt again, with the selection and the pictures it carried. */
  readonly onRetry: (
    prompt: string,
    request: CommandRequest | null,
    attachments: readonly TurnAttachment[],
  ) => void;
  readonly retryDisabled: boolean;
  readonly permission: PermissionControls;
}

function Ending({
  turn,
  latest,
  onRetry,
  retryDisabled,
}: Pick<TurnViewProps, 'turn' | 'latest' | 'onRetry' | 'retryDisabled'>) {
  const { prompt } = turn;
  switch (turn.status) {
    case 'interrupted':
      return (
        <p className="flex items-center gap-1.5 text-sm text-ink-3">
          <Square aria-hidden="true" className="size-3" />
          Stopped
        </p>
      );
    case 'max-turns':
      return (
        <p className="flex items-center gap-1.5 text-sm text-warn">
          <TriangleAlert aria-hidden="true" className="size-3.5" />
          Stopped at the step limit
        </p>
      );
    case 'cut-off':
      return (
        <p className="flex items-center gap-1.5 text-sm text-ink-3">
          <Unplug aria-hidden="true" className="size-3.5" />
          Cut off when the agent restarted
        </p>
      );
    case 'failed':
      return (
        <div className="flex flex-col items-start gap-2 rounded-node border border-line bg-surface-2 p-3">
          <StatusPill tone="fail">Failed</StatusPill>
          <p className="wrap-anywhere text-sm text-ink-2">{failureText(turn)}</p>
          {latest && prompt !== null ? (
            <Button
              size="sm"
              icon={<RotateCcw />}
              disabled={retryDisabled}
              onClick={() => {
                onRetry(prompt, turn.request, turn.attachments);
              }}
            >
              Try again
            </Button>
          ) : null}
        </div>
      );
    default:
      return null;
  }
}

/** One exchange: what the person asked, then the agent's text, steps, changes and ending. */
export function TurnView({
  turn,
  turnKey,
  cwd,
  latest,
  isOpen,
  onToggle,
  onSuggest,
  onRetry,
  retryDisabled,
  permission,
}: TurnViewProps) {
  const live = turn.status === 'running';
  const parts = groupBlocks(turn.blocks);
  const finalText = parts.findLast((part) => part.kind === 'text');
  const prompts =
    latest && turn.status === 'completed' && finalText?.kind === 'text'
      ? splitReply(finalText.text).prompts
      : [];
  const changesKey = `${turnKey}:changes`;
  const body = parts.map((part, index) => {
    const key = `${turnKey}:${String(index)}`;
    if (part.kind === 'permission') {
      return (
        <PermissionCard
          key={part.block.requestId}
          block={part.block}
          allowSession={permission.allowSession}
          onReply={(decision) => permission.onReply(part.block.requestId, decision)}
        />
      );
    }
    if (part.kind === 'steps') {
      return (
        <StepsGroup
          key={key}
          steps={part.steps}
          cwd={cwd}
          live={live}
          open={isOpen(key)}
          onToggle={() => {
            onToggle(key);
          }}
          listId={`steps-${key.replaceAll(':', '-')}`}
        />
      );
    }
    const text = part.last ? splitReply(part.text).body : part.text;
    return text.trim().length === 0 ? null : (
      <p key={key} className="max-w-[72ch] wrap-anywhere whitespace-pre-wrap text-md text-ink">
        {text.trim()}
      </p>
    );
  });
  const suggestions = prompts.map((prompt) => (
    <button
      key={prompt}
      type="button"
      onClick={() => {
        onSuggest(prompt);
      }}
      className="press focus-ring flex min-h-8 items-center gap-2 rounded-ctl px-1 py-1 text-left text-sm text-ink-2 hover:text-ink"
    >
      <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" />
      <span className="min-w-0 wrap-anywhere">{prompt}</span>
    </button>
  ));
  return (
    <article aria-label={`Turn ${String(turn.turnId)}`} className="flex flex-col gap-3">
      {turn.prompt === null ? null : (
        <div
          className={
            // A command about an element takes the full width, so its chip never pushes it out.
            turn.request === null
              ? 'ml-6 max-w-[72ch] self-end rounded-node bg-surface-3 px-3.5 py-2.5'
              : 'ml-6 min-w-0 self-stretch rounded-node bg-surface-3 px-3.5 py-2.5'
          }
        >
          <h3 className="sr-only">You</h3>
          {turn.request === null ? null : isCommentsRequest(turn.request) ? (
            <CommentChips comments={turn.request.comments} />
          ) : (
            <SelectionChip context={turn.request.selection} />
          )}
          <SentImages attachments={turn.attachments} />
          <p className="max-w-[72ch] wrap-anywhere whitespace-pre-wrap text-md text-ink">
            {turn.prompt}
          </p>
        </div>
      )}
      <h3 className="sr-only">Agent</h3>
      {body}
      {live && turn.blocks.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-ink-3">
          <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
          Working
        </p>
      ) : null}
      <ChangesPill
        edits={turn.fileEdits}
        cwd={cwd}
        open={isOpen(changesKey)}
        onToggle={() => {
          onToggle(changesKey);
        }}
        listId={`changes-${changesKey.replaceAll(':', '-')}`}
      />
      <Ending turn={turn} latest={latest} onRetry={onRetry} retryDisabled={retryDisabled} />
      {prompts.length === 0 ? null : (
        <nav aria-label="Next prompts" className="-ml-1 flex flex-col items-start">
          {suggestions}
        </nav>
      )}
    </article>
  );
}
