import { TriangleAlert } from 'lucide-react';
import type { RefObject } from 'react';

import { Button, Dialog } from '../../components/index.ts';

export interface DontAskConfirmProps {
  readonly open: boolean;
  /** `settings` changes the default for new chats; `chat` changes only the open chat. */
  readonly scope: 'settings' | 'chat';
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** Where focus goes on close if the control that opened the dialog is gone. */
  readonly returnFocus?: RefObject<HTMLElement | null>;
}

const SCOPE_LINE: Record<DontAskConfirmProps['scope'], string> = {
  settings: 'New chats start this way. An open chat keeps its own mode.',
  chat: 'Only this chat changes. New chats start in the mode from Settings.',
};

/**
 * The warning before the mode that never asks: what the agent may then do, what still protects
 * the project, and how far the change reaches. Cancel is focused first, so Enter never turns it on
 * by accident.
 */
export function DontAskConfirm({
  open,
  scope,
  onConfirm,
  onCancel,
  returnFocus,
}: DontAskConfirmProps) {
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Turn on Don't ask?"
      description="The agent then runs every command and edit without asking you first."
      {...(returnFocus === undefined ? {} : { returnFocus })}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} data-autofocus>
            Cancel
          </Button>
          <Button variant="primary" onClick={onConfirm}>
            Turn on Don&apos;t ask
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="flex items-start gap-2 rounded-node bg-warn-soft px-3 py-2.5 text-ink">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />
          <span>
            <span className="font-medium">Warning:</span> that includes installing packages,
            deleting files, using the network and working outside the project folder.
          </span>
        </p>
        <p className="text-ink-2">
          Each turn&apos;s changes still go through proposals, Stop ends a turn at any time, and a
          write into the project&apos;s .git or .frisket folder still asks.
        </p>
        <p className="text-ink-2">{SCOPE_LINE[scope]}</p>
      </div>
    </Dialog>
  );
}
