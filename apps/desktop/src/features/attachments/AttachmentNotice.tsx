import { CircleAlert } from 'lucide-react';

import { cx } from '../../components/cx.ts';

/** Why a picture was left out, read out politely and kept until the person acts again. */
export function AttachmentNotice({
  message,
  className,
}: {
  readonly message: string | null;
  readonly className?: string;
}) {
  return (
    <p role="status" className={cx('text-sm text-fail empty:hidden', className)}>
      {message === null ? null : (
        <span className="flex items-start gap-1.5">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{message}</span>
        </span>
      )}
    </p>
  );
}
