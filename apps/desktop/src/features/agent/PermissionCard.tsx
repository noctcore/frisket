import type { PermissionDecision } from '@frisket/contracts';
import { CircleAlert, Clock, ShieldCheck, ShieldOff, ShieldX } from 'lucide-react';
import type { KeyboardEvent } from 'react';

import { cx } from '../../components/cx.ts';
import { Button } from '../../components/index.ts';
import type { PermissionBlock } from '../../lib/session-state.ts';
import {
  clock,
  LAST_CALL_SECONDS,
  outcomeText,
  requestQuestion,
  requestTarget,
  spokenDuration,
} from './permission-copy.ts';
import { usePermissionCard } from './PermissionCard.hooks.ts';
import { PermissionPreview } from './PermissionPreview.tsx';

export interface PermissionCardProps {
  readonly block: PermissionBlock;
  /** False in the mode that always asks: no approval outlives the call. */
  readonly allowSession: boolean;
  /** Sends the answer; rejects when the sidecar refused it. */
  readonly onReply: (decision: PermissionDecision) => Promise<void>;
}

/** Enter never approves: an approval takes a click or Space on purpose. */
function blockEnter(event: KeyboardEvent<HTMLButtonElement>): void {
  if (event.key === 'Enter') event.preventDefault();
}

function Outcome({
  block,
  focusRef,
}: {
  readonly block: PermissionBlock;
  readonly focusRef: React.RefObject<HTMLParagraphElement | null>;
}) {
  const status = block.status === 'open' ? 'cancelled' : block.status;
  const allowed = status === 'allow-once' || status === 'allow-session';
  const Icon = allowed ? ShieldCheck : status === 'cancelled' ? ShieldOff : ShieldX;
  const tone = allowed ? 'text-pass' : status === 'cancelled' ? 'text-ink-3' : 'text-fail';
  return (
    <p
      ref={focusRef}
      tabIndex={-1}
      className="focus-ring grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 rounded-ctl text-sm"
    >
      <Icon aria-hidden="true" className={`mt-[3px] size-3.5 shrink-0 ${tone}`} />
      {/* A hanging indent: a long target wraps under the words, never under the icon. */}
      <span className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5">
        <span className={tone}>{outcomeText(status, block.timeoutMs)}</span>
        {/* Two lines at most, rather than losing the part that was answered. */}
        <span
          className="mono line-clamp-2 min-w-0 break-all text-ink-3"
          title={requestTarget(block)}
        >
          {requestTarget(block)}
        </span>
      </span>
    </p>
  );
}

/**
 * A tool call waiting for the person, inline in the conversation where the agent asked. It names
 * the tool, shows the exact command or text and the folder, and counts down to the automatic
 * deny. Focus lands on Deny, which comes first; Enter never approves. Once answered (or timed
 * out) it shrinks to one line that stays in the transcript.
 */
export function PermissionCard({ block, allowSession, onReply }: PermissionCardProps) {
  const open = block.status === 'open';
  const { denyRef, outcomeRef, pending, error, secondsLeft, reply, onFocus, onBlur } =
    usePermissionCard(open, block.deadline, onReply);
  const idBase = `permission-${block.requestId}`;

  if (!open) return <Outcome block={block} focusRef={outcomeRef} />;

  const busy = pending !== null;
  const expired = secondsLeft === 0;

  return (
    <section
      aria-labelledby={`${idBase}-title`}
      aria-describedby={`${idBase}-where`}
      onFocus={onFocus}
      onBlur={onBlur}
      className="flex flex-col gap-3 rounded-node border border-line-2 bg-surface p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 id={`${idBase}-title`} className="text-md font-medium text-ink">
          {requestQuestion(block)}
        </h4>
        {secondsLeft === null ? null : (
          <p
            className={cx(
              'flex items-center gap-1 text-sm',
              secondsLeft <= LAST_CALL_SECONDS ? 'text-warn' : 'text-ink-3',
            )}
          >
            <Clock aria-hidden="true" className="size-3.5 shrink-0" />
            {/* The live region reads the deadline; the ticking clock is for the eye only. */}
            <span aria-hidden="true" className="tabular-nums">
              {expired ? 'Denying now' : `Denied in ${clock(secondsLeft)}`}
            </span>
            {block.timeoutMs === null ? null : (
              <span className="sr-only">
                Denied if not answered within {spokenDuration(block.timeoutMs)}
              </span>
            )}
          </p>
        )}
      </div>
      <dl
        id={`${idBase}-where`}
        className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm"
      >
        <dt className="text-ink-3">Tool</dt>
        <dd className="mono truncate text-ink">{block.toolName}</dd>
        <dt className="text-ink-3">Folder</dt>
        {/* The whole path, so it is plain where the tool acts; long paths wrap. */}
        <dd className="mono break-all text-ink">{block.projectPath}</dd>
      </dl>
      <PermissionPreview
        preview={block.preview}
        inputSummary={block.inputSummary}
        idBase={idBase}
      />
      {error === null ? null : (
        <p className="flex items-start gap-1.5 text-sm text-fail">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          The answer did not reach the agent: {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          ref={denyRef}
          size="sm"
          busy={pending === 'deny'}
          disabled={busy || expired}
          onClick={() => {
            reply('deny');
          }}
        >
          Deny
        </Button>
        <Button
          size="sm"
          busy={pending === 'allow-once'}
          disabled={busy || expired}
          onKeyDown={blockEnter}
          onClick={() => {
            reply('allow-once');
          }}
        >
          Allow once
        </Button>
        {allowSession ? (
          <Button
            size="sm"
            variant="ghost"
            busy={pending === 'allow-session'}
            disabled={busy || expired}
            onKeyDown={blockEnter}
            onClick={() => {
              reply('allow-session');
            }}
          >
            Allow for this chat
          </Button>
        ) : null}
      </div>
    </section>
  );
}
