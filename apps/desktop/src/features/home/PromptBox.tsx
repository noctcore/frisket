import { ArrowRight } from 'lucide-react';
import { useId } from 'react';

import { Button, Chip, Textarea } from '../../components/index.ts';
import { ModelPicker } from '../agent/ModelPicker.tsx';
import type { HomeModelChoice } from '../agent/ModelPicker.hooks.ts';
import { AttachButton } from '../attachments/AttachButton.tsx';
import { AttachmentNotice } from '../attachments/AttachmentNotice.tsx';
import { AttachmentRow } from '../attachments/AttachmentRow.tsx';
import { type Attachment, useAttachments } from '../attachments/Attachments.hooks.ts';
import { PROMPT_MAX_CHARS, tooLongNote } from '../attachments/limits.ts';
import { PROJECT_TYPES, type ProjectTypeId } from './copy.ts';
import { usePromptForm } from './PromptBox.hooks.ts';

export interface PromptBoxProps {
  readonly busy: boolean;
  readonly error: string | null;
  readonly modelChoice: HomeModelChoice;
  /** `images` are the pictures attached; they go with the project's first message. */
  readonly onStart: (
    prompt: string,
    type: ProjectTypeId | null,
    images: readonly Attachment[],
  ) => void;
}

/** The centred prompt: what to make, what kind of site, and the one primary action. */
export function PromptBox({ busy, error, modelChoice, onStart }: PromptBoxProps) {
  const form = usePromptForm();
  const attach = useAttachments();
  const { prompt, setPrompt, type, toggleType, missing, fieldRef } = form;
  const questionId = useId();
  const typesId = useId();
  const modelId = useId();
  const errorId = useId();

  const submit = () => {
    if (busy || attach.busy || prompt.length > PROMPT_MAX_CHARS) return;
    form.submit(() => {
      onStart(prompt, type, attach.items);
    });
  };

  const chips = PROJECT_TYPES.map((entry) => (
    <Chip
      key={entry.id}
      selected={type === entry.id}
      onToggle={() => {
        toggleType(entry.id);
      }}
    >
      {entry.label}
    </Chip>
  ));

  return (
    <form
      aria-label="Start a project"
      className={`flex w-full flex-col gap-4 rounded-node ${attach.dragging ? 'outline outline-1 outline-offset-[14px] outline-ink' : ''}`}
      {...attach.dropTarget}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p id={questionId} className="text-center text-lg font-semibold leading-snug text-ink">
        What do you want to make?
      </p>
      <AttachmentRow
        items={attach.items}
        busy={attach.busy}
        onRemove={attach.remove}
        onEmpty={() => {
          fieldRef.current?.focus();
        }}
      />
      <Textarea
        label="What do you want to make?"
        hideLabel
        aria-labelledby={questionId}
        ref={fieldRef}
        {...(missing ? { error: 'Describe what to make first.' } : {})}
        rows={4}
        value={prompt}
        placeholder="A landing page for a small bakery, warm and simple"
        {...(error === null || missing ? {} : { 'aria-describedby': errorId })}
        onChange={(event) => {
          setPrompt(event.target.value);
        }}
        {...attach.pasteTarget}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          submit();
        }}
      />
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-3">
        <AttachButton onFiles={attach.add} room={attach.room} disabled={busy} labelled />
        <span className={`text-sm ${attach.dragging ? 'text-ink' : 'text-ink-3'}`}>
          {attach.dragging ? 'Drop images to attach them' : 'or paste or drop pictures'}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-3">
        <span id={typesId} className="text-sm text-ink-2">
          It is a
        </span>
        <div role="group" aria-labelledby={typesId} className="flex flex-wrap justify-center gap-2">
          {chips}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-3">
        <span id={modelId} className="text-sm text-ink-2">
          Made with
        </span>
        <ModelPicker
          models={modelChoice.models}
          model={modelChoice.model}
          loading={modelChoice.loading}
          locked={busy}
          onChange={modelChoice.setModel}
          lockedHint="The project is starting"
          labelledBy={modelId}
          className="min-w-36"
        />
      </div>
      <AttachmentNotice
        message={prompt.length > PROMPT_MAX_CHARS ? tooLongNote(prompt.length) : attach.notice}
      />
      {error === null ? null : (
        <p id={errorId} role="alert" className="text-sm text-fail">
          The project could not be started: {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
        <Button
          type="submit"
          variant="primary"
          icon={<ArrowRight />}
          busy={busy}
          disabled={attach.busy}
        >
          Start the project
        </Button>
        <span className="hidden text-sm text-ink-3 sm:inline">Ctrl or Cmd + Enter</span>
      </div>
    </form>
  );
}
