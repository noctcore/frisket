import { Paperclip } from 'lucide-react';

import { Button, IconButton } from '../../components/index.ts';
import { useFilePicker } from './AttachButton.hooks.ts';
import { IMAGE_ACCEPT } from './limits.ts';

export interface AttachButtonProps {
  readonly onFiles: (files: readonly File[]) => void;
  /** How many more pictures fit; the button is off at 0. */
  readonly room: number;
  readonly disabled?: boolean;
  /** Shows the name beside the icon (Home, where nothing else says what the clip is for). */
  readonly labelled?: boolean;
}

/** The paperclip: opens the file picker. The input itself is never shown or tabbed to. */
export function AttachButton({
  onFiles,
  room,
  disabled = false,
  labelled = false,
}: AttachButtonProps) {
  const { bindInput, openPicker } = useFilePicker();
  const label = room === 0 ? 'Attach images (the message is full)' : 'Attach images';
  const trigger = labelled ? (
    <Button
      size="sm"
      icon={<Paperclip />}
      disabled={disabled || room === 0}
      aria-label={label}
      onClick={openPicker}
    >
      Attach images
    </Button>
  ) : (
    <IconButton
      label={label}
      icon={<Paperclip />}
      size="sm"
      disabled={disabled || room === 0}
      onClick={openPicker}
    />
  );
  return (
    <>
      {trigger}
      <input
        ref={bindInput}
        type="file"
        multiple
        accept={IMAGE_ACCEPT}
        hidden
        tabIndex={-1}
        data-testid="attach-input"
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          // The same file can be picked again after it was removed.
          event.target.value = '';
        }}
      />
    </>
  );
}
