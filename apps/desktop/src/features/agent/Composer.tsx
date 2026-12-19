import type { ModelDescriptor } from '@frisket/contracts';
import { ArrowUp, ChevronDown, LoaderCircle, Square } from 'lucide-react';
import type { KeyboardEvent, RefObject } from 'react';

import { IconButton } from '../../components/index.ts';

export interface ComposerProps {
  readonly draft: string;
  readonly onDraft: (text: string) => void;
  readonly fieldRef: RefObject<HTMLTextAreaElement | null>;
  readonly onSend: () => void;
  readonly onStop: () => void;
  /** A turn runs: Stop replaces Send and Enter does not send. */
  readonly running: boolean;
  /** Sending is not possible at all (no project folder yet, or a prompt on its way). */
  readonly blocked: boolean;
  /** A prompt is on its way (a session start or a send in flight): Send shows a spinner. */
  readonly sending: boolean;
  readonly placeholder: string;
  readonly modelChoice: ModelChoice;
  readonly describedBy?: string;
}

/** The model chip: the provider's models, the one in use, and whether it can still change. */
export interface ModelChoice {
  readonly models: readonly ModelDescriptor[];
  readonly model: string | null;
  readonly locked: boolean;
  readonly onChange: (model: string) => void;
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
  running,
  blocked,
  sending,
  placeholder,
  modelChoice,
  describedBy,
}: ComposerProps) {
  const { models, model, locked: modelLocked, onChange: onModel } = modelChoice;
  const canSend = !running && !blocked && draft.trim().length > 0;
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend) onSend();
  };
  const options =
    models.length > 0
      ? models
      : [{ id: model ?? 'default', displayName: model ?? 'Default model', isDefault: true }];
  const optionList = options.map((entry) => (
    <option key={entry.id} value={entry.id}>
      {entry.displayName}
    </option>
  ));
  return (
    <div className="rounded-node border border-ctl bg-surface focus-within:border-ink">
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
        className="block max-h-48 min-h-20 w-full resize-none bg-transparent px-3.5 pt-3 text-md text-ink outline-none placeholder:text-ink-3"
      />
      <div className="flex items-center gap-2 px-2.5 pb-2.5">
        <label className="relative inline-flex">
          <span className="sr-only">Model</span>
          <select
            value={model ?? options[0]?.id}
            disabled={modelLocked}
            title={modelLocked ? 'Start a new chat to change the model' : undefined}
            onChange={(event) => {
              onModel(event.target.value);
            }}
            className="press focus-ring h-7 appearance-none rounded-pill border border-line-2 bg-surface pl-3 pr-7 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink disabled:cursor-default disabled:hover:bg-surface"
          >
            {optionList}
          </select>
          <ChevronDown
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-ink-3"
          />
        </label>
        <span className="ml-auto" />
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
