import { useId } from 'react';

import { Button } from '../../components/index.ts';
import type { OverlayNoticeView } from './OverlayNotice.hooks.ts';

/**
 * Shown in the inspector's Selection card when a proof runs an older selection script (a project
 * made before Select was opt in). That script always selects, so this says so and offers the one
 * file update.
 */
export function OverlayNotice({ notice }: { readonly notice: OverlayNoticeView }) {
  const reasonId = useId();
  if (!notice.outdated) return null;
  const updating = notice.phase === 'updating';
  return (
    <div
      role="group"
      aria-label="Selection script"
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-ctl border border-line bg-surface-2 px-3 py-2 text-sm"
    >
      <p className="min-w-0 flex-1 basis-48 text-ink">
        This project&apos;s selection script is out of date, so Select cannot be turned off here
        yet.
        {notice.blocked === null ? null : (
          <span id={reasonId} className="mt-1 block text-ink-2">
            {notice.blocked}
          </span>
        )}
        {notice.phase === 'failed' ? (
          <span role="alert" className="mt-1 block break-words text-ink-2">
            {notice.error ?? 'The script could not be updated.'}
          </span>
        ) : null}
      </p>
      <Button
        size="sm"
        busy={updating}
        disabled={notice.blocked !== null}
        aria-describedby={notice.blocked === null ? undefined : reasonId}
        onClick={notice.update}
      >
        Update
      </Button>
    </div>
  );
}
