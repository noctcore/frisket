import { Check, CircleX, Info, TriangleAlert, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { Button } from './Button.tsx';
import { cx } from './cx.ts';
import { IconButton } from './IconButton.tsx';
import { useTopModal } from './modal-stack.ts';
import { useToastDismiss, useToastHost, useToastQueue } from './Toast.hooks.ts';
import { ToastContext, type ToastEntry } from './toast-context.ts';

const ICONS = {
  neutral: { icon: Info, className: 'text-ink-2' },
  pass: { icon: Check, className: 'text-pass' },
  warn: { icon: TriangleAlert, className: 'text-warn' },
  fail: { icon: CircleX, className: 'text-fail' },
} as const;

export interface ToastItemProps {
  readonly toast: ToastEntry;
  readonly onDismiss: (id: number) => void;
}

export function ToastItem({ toast, onDismiss }: ToastItemProps) {
  const { icon: Icon, className: iconClass } = ICONS[toast.tone ?? 'neutral'];
  const dismiss = useToastDismiss(toast.id, onDismiss, toast.action === undefined);
  const description =
    toast.description === undefined ? null : (
      <p className="mt-0.5 text-sm text-ink-2">{toast.description}</p>
    );
  const action =
    toast.action === undefined ? null : (
      <Button
        size="sm"
        className="mt-2"
        onClick={() => {
          toast.action?.onAction();
          dismiss();
        }}
      >
        {toast.action.label}
      </Button>
    );
  return (
    <li className="pop-in pointer-events-auto flex w-80 max-w-full items-start gap-3 rounded-node border border-line bg-surface p-3 text-ink shadow-panel">
      <Icon aria-hidden="true" className={cx('mt-0.5 size-4 shrink-0', iconClass)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{toast.title}</p>
        {description}
        {action}
      </div>
      <IconButton
        label="Dismiss"
        icon={<X />}
        size="sm"
        tooltip={false}
        onClick={dismiss}
        className="-my-1 -mr-1"
      />
    </li>
  );
}

export interface ToastProviderProps {
  readonly children: ReactNode;
}

/**
 * Holds the toasts and renders them bottom right in a polite live region. `aria-atomic` is off so
 * a new toast is read on its own instead of the whole stack again. While a modal Dialog is open
 * the region moves into it, since everything outside a modal dialog is inert; it moves as the
 * same element (see `useToastHost`), so toasts keep their timers and the live region is not
 * recreated.
 */
export function ToastProvider({ children }: ToastProviderProps) {
  const { toasts, api } = useToastQueue();
  const host = useToastHost(useTopModal());
  const items = toasts.map((toast) => (
    <ToastItem key={toast.id} toast={toast} onDismiss={api.dismiss} />
  ));
  const region = (
    <section aria-label="Notifications" className="pointer-events-none fixed bottom-4 right-4 z-40">
      <div role="status" aria-live="polite" aria-atomic="false">
        <ol className="flex flex-col items-end gap-2">{items}</ol>
      </div>
    </section>
  );
  return (
    <ToastContext value={api}>
      {children}
      {createPortal(region, host)}
    </ToastContext>
  );
}
