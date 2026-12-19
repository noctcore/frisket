import { Check, CircleAlert, LoaderCircle } from 'lucide-react';

import type { SaveState } from './Settings.hooks.ts';

/** Where a section says its last change saved, or why it did not. Changes save as they are made. */
export function SaveStatus({
  state,
  idle = 'Changes save as you make them',
}: {
  readonly state: SaveState;
  /** What shows before anything was saved. */
  readonly idle?: string;
}) {
  if (state.status === 'failed') {
    return (
      <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-fail">
        <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
        Not saved: {state.message}
      </p>
    );
  }
  const content =
    state.status === 'saving' ? (
      <>
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        Saving
      </>
    ) : state.status === 'saved' ? (
      <>
        <Check aria-hidden="true" className="size-4 text-pass" />
        Saved
      </>
    ) : (
      idle
    );
  return (
    <p role="status" className="flex items-center gap-1.5 text-sm text-ink-2">
      {content}
    </p>
  );
}
