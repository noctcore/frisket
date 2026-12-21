import { ArrowUp, CircleAlert, Info, LoaderCircle } from 'lucide-react';
import { type KeyboardEvent, useId } from 'react';

import { IconButton } from '../../components/index.ts';
import { SEND_BUTTON } from '../agent/Composer.tsx';
import { type SelectionCommand, useBlockedNudge } from './CommandField.hooks.ts';

const PHASE_TEXT = {
  capturing: 'Taking a crop of the element',
  sending: 'Sending to the agent',
} as const;

/**
 * The command field: the one place on Design to ask for a change to the selected element. Enter
 * sends, Shift+Enter adds a line. Without a selection it is a compact disabled row (the hint
 * above it says how to pick one; the reason is only read with the field); while a turn runs or a
 * proposal waits, drafting stays possible and the reason sending waits is shown in full ink and
 * read with the field. The request, with the element as a chip, lands in the agent
 * panel's conversation.
 */
export function CommandField({ command }: { readonly command: SelectionCommand }) {
  const fieldId = useId();
  const hintId = useId();
  const statusId = useId();
  const { draft, setDraft, phase, blocked, error, submit } = command;
  const noSelection = !command.selected;
  const busy = phase !== 'idle';
  const canSend = blocked === null && !busy && draft.trim().length > 0;
  const nudge = useBlockedNudge(blocked);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) submit();
    else if (!busy) nudge.again();
  };
  const status = busy ? PHASE_TEXT[phase] : (error ?? blocked);
  return (
    <div className="mt-4 flex flex-col gap-1.5 border-t border-line pt-4">
      <label htmlFor={fieldId} className="text-sm font-medium text-ink-2">
        {command.target === null ? 'Change this element' : `Change ${command.target}`}
      </label>
      <span id={hintId} className="sr-only">
        Enter sends, Shift+Enter adds a line.
      </span>
      <div
        className={
          noSelection
            ? 'rounded-node border border-line bg-surface-2'
            : 'rounded-node border border-ctl bg-surface transition-colors duration-150 ease-out hover:border-ink-3 focus-within:border-ink focus-within:ring-1 focus-within:ring-ink motion-reduce:transition-none'
        }
      >
        <textarea
          id={fieldId}
          rows={noSelection ? 1 : 2}
          value={draft}
          disabled={noSelection}
          placeholder={
            noSelection ? 'Needs a selected element' : 'Make it bolder, tighten the spacing…'
          }
          aria-describedby={status === null ? hintId : `${hintId} ${statusId}`}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          onKeyDown={onKeyDown}
          className={
            noSelection
              ? 'block min-h-10 w-full resize-none bg-transparent px-3 py-2.5 text-md outline-none placeholder:text-ink-3 disabled:cursor-not-allowed'
              : 'block max-h-40 min-h-16 w-full resize-none bg-transparent px-3 pt-2.5 text-md text-ink outline-none placeholder:text-ink-3'
          }
        />
        {noSelection ? null : (
          <div className="flex items-center gap-2 px-2.5 pb-2">
            <span aria-hidden="true" className="text-sm text-ink-3">
              {blocked === null && !busy ? 'Enter to send' : ''}
            </span>
            <span className="ml-auto" />
            <IconButton
              label="Send to the agent"
              icon={busy ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
              size="sm"
              disabled={!canSend}
              aria-busy={busy || undefined}
              onClick={submit}
              className={SEND_BUTTON}
            />
          </div>
        )}
      </div>
      {/* Sending, a refusal and Enter while waiting are announced; the standing reasons are read with the field. */}
      <span aria-live="polite" className="sr-only">
        <span key={nudge.key}>{busy ? PHASE_TEXT[phase] : (error ?? nudge.text)}</span>
      </span>
      {status === null ? null : (
        <p
          id={statusId}
          className={
            noSelection
              ? 'sr-only'
              : error !== null && !busy
                ? 'flex items-start gap-1.5 text-sm text-fail'
                : busy
                  ? 'flex items-start gap-1.5 text-sm text-ink-2'
                  : 'flex items-start gap-1.5 text-sm text-ink'
          }
        >
          {busy ? (
            <LoaderCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 animate-spin" />
          ) : error !== null ? (
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          ) : (
            <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
          )}
          {status}
        </p>
      )}
    </div>
  );
}
