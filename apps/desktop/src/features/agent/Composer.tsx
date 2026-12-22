import { ArrowUp, LoaderCircle, Square } from 'lucide-react';
import type { KeyboardEvent, RefObject } from 'react';

import { IconButton } from '../../components/index.ts';
import { AttachButton } from '../attachments/AttachButton.tsx';
import { AttachmentNotice } from '../attachments/AttachmentNotice.tsx';
import { PROMPT_MAX_CHARS, tooLongNote } from '../attachments/limits.ts';
import { AttachmentRow } from '../attachments/AttachmentRow.tsx';
import type { AttachmentControls } from '../attachments/Attachments.hooks.ts';
import { type ModelPickerProps, ModelPicker } from './ModelPicker.tsx';
import { ModeMenu, type ModeChoice } from './ModeMenu.tsx';

/** What the conversation is doing, as far as the composer cares. */
export interface ComposerStatus {
  /** A turn runs: Stop replaces Send and Enter does not send. */
  readonly running: boolean;
  /** Sending is not possible at all (no project folder yet, or a prompt on its way). */
  readonly blocked: boolean;
  /** A prompt is on its way (a session start or a send in flight): Send shows a spinner. */
  readonly sending: boolean;
}

export interface ComposerProps {
  readonly draft: string;
  readonly onDraft: (text: string) => void;
  readonly fieldRef: RefObject<HTMLTextAreaElement | null>;
  readonly onSend: () => void;
  readonly onStop: () => void;
  readonly status: ComposerStatus;
  readonly placeholder: string;
  readonly modelChoice: ModelPickerProps;
  readonly modeChoice: ModeChoice;
  /** Pictures attached to the message: paste, drop and the paperclip. */
  readonly attach: AttachmentControls;
  readonly describedBy?: string;
}

/** The ink send button, shared with the inspector's command field. */
export const SEND_BUTTON =
  'size-8 rounded-ctl border-transparent bg-ink text-surface hover:bg-ink-2 hover:text-surface disabled:not-aria-busy:bg-surface-3 disabled:not-aria-busy:text-ink-3 disabled:not-aria-busy:opacity-100';

const HINT_ID = 'agent-composer-hint';

/**
 * Where the person types. Enter sends, Shift+Enter adds a line. Typing stays possible while a
 * turn runs, so the next request can be drafted; only sending waits for the turn to end.
 */
export function Composer({
  draft,
  onDraft,
  fieldRef,
  onSend,
  onStop,
  status,
  placeholder,
  modelChoice,
  modeChoice,
  attach,
  describedBy,
}: ComposerProps) {
  const { running, blocked, sending } = status;
  const tooLong = draft.length > PROMPT_MAX_CHARS;
  const canSend = !running && !blocked && !attach.busy && !tooLong && draft.trim().length > 0;
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSend();
  };
  return (
    <div
      {...attach.dropTarget}
      className={`rounded-node border bg-surface shadow-[0_1px_2px_var(--sh-1)] transition-colors duration-150 focus-within:border-ink ${attach.dragging ? 'border-ink bg-surface-2' : 'border-ctl'}`}
    >
      <AttachmentRow
        items={attach.items}
        busy={attach.busy}
        onRemove={attach.remove}
        onEmpty={() => {
          fieldRef.current?.focus();
        }}
        className="px-2.5 pt-2.5"
      />
      <label htmlFor="agent-composer" className="sr-only">
        Message the agent
      </label>
      <span id={HINT_ID} className="sr-only">
        Enter sends, Shift+Enter adds a line.
      </span>
      <textarea
        id="agent-composer"
        ref={fieldRef}
        rows={3}
        value={draft}
        placeholder={placeholder}
        aria-describedby={describedBy === undefined ? HINT_ID : `${HINT_ID} ${describedBy}`}
        onChange={(event) => {
          onDraft(event.target.value);
        }}
        onKeyDown={onKeyDown}
        {...attach.pasteTarget}
        // Grows with what is typed, from three lines up to the cap, then scrolls.
        className="block max-h-48 min-h-20 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-md text-ink outline-none [field-sizing:content] placeholder:text-ink-3"
      />
      <AttachmentNotice
        message={tooLong ? tooLongNote(draft.length) : attach.notice}
        className="px-3.5 pb-2"
      />
      <div className="flex items-end gap-2 px-2 pb-2">
        {/* The chips wrap among themselves; Send stays at the end of the row. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <ModelPicker {...modelChoice} className="min-w-0 truncate [field-sizing:content]" />
          <ModeMenu choice={modeChoice} />
        </div>
        <AttachButton onFiles={attach.add} room={attach.room} />
        {running ? (
          <IconButton
            label="Stop"
            icon={<Square className="fill-current" />}
            size="sm"
            onClick={onStop}
            className={SEND_BUTTON}
          />
        ) : (
          <IconButton
            label="Send"
            icon={sending ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
            size="sm"
            disabled={!canSend}
            aria-busy={sending || undefined}
            onClick={onSend}
            className={SEND_BUTTON}
          />
        )}
      </div>
    </div>
  );
}
