import { X } from 'lucide-react';
import { type ReactNode, type RefObject, useId } from 'react';

import { cx } from './cx.ts';
import { useModalDialog } from './Dialog.hooks.ts';
import { IconButton } from './IconButton.tsx';

export interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The heading; it names the dialog. */
  readonly title: string;
  readonly description?: string;
  readonly children?: ReactNode;
  /** Actions at the bottom right; put the primary one last. */
  readonly footer?: ReactNode;
  readonly className?: string;
  /**
   * Where focus goes on close if the element that opened the dialog is gone. Defaults to the
   * `<main>` landmark. Pass a stable ref from useRef.
   */
  readonly returnFocus?: RefObject<HTMLElement | null>;
}

/**
 * A modal dialog for a decision that blocks the flow. Prefer inline UI; reach for this only when
 * the person must answer before going on. Focus is trapped while open and returns on close.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
  returnFocus,
}: DialogProps) {
  const id = useId();
  const { ref, onKeyDown, onCancel } = useModalDialog(open, onClose, returnFocus);
  if (!open) return null;
  const descriptionLine =
    description === undefined ? null : (
      <p id={`${id}-description`} className="mt-1 text-sm text-ink-2">
        {description}
      </p>
    );
  const footerRow =
    footer === undefined ? null : (
      <footer className="mt-5 flex flex-wrap justify-end gap-2">{footer}</footer>
    );
  return (
    <dialog
      ref={ref}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={description === undefined ? undefined : `${id}-description`}
      onKeyDown={onKeyDown}
      onCancel={onCancel}
      className={cx(
        'dialog pop-in m-auto w-[min(28rem,calc(100vw-2rem))] rounded-panel border border-line bg-surface p-5 text-ink shadow-panel',
        className,
      )}
    >
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-title`} className="text-lg font-semibold leading-tight text-ink">
            {title}
          </h2>
          {descriptionLine}
        </div>
        <IconButton
          label="Close"
          icon={<X />}
          size="sm"
          tooltip={false}
          onClick={onClose}
          className="-mr-1.5 -mt-1"
        />
      </header>
      {children === undefined ? null : <div className="mt-4 text-sm">{children}</div>}
      {footerRow}
    </dialog>
  );
}
