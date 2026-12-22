import { X } from 'lucide-react';

import { cx } from '../../components/cx.ts';
import type { Attachment } from './Attachments.hooks.ts';

export interface AttachmentRowProps {
  readonly items: readonly Attachment[];
  readonly onRemove: (id: string) => void;
  /** Reading pictures: the row says so, so a slow one is not mistaken for nothing happening. */
  readonly busy?: boolean;
  /** Called when the last picture was removed from the keyboard or mouse: where focus goes next. */
  readonly onEmpty?: () => void;
  readonly className?: string;
}

/**
 * The pictures attached to a message that is not sent yet: a thumbnail, its name and a remove
 * button each. Nothing in it is positioned over anything else, so it wraps with the width and
 * the buttons are plain, named tab stops.
 */
export function AttachmentRow({
  items,
  onRemove,
  busy = false,
  onEmpty,
  className,
}: AttachmentRowProps) {
  if (items.length === 0 && !busy) return null;
  // Focus moves to a neighbouring remove button first (or out to the field when none is left), so
  // a keyboard user is not dropped onto the page when the button they pressed goes away.
  const removeFrom = (button: HTMLButtonElement, id: string) => {
    const all = Array.from(button.closest('ul')?.querySelectorAll('button') ?? []);
    const at = all.indexOf(button);
    const next = all[at + 1] ?? all[at - 1];
    if (next === undefined) onEmpty?.();
    else next.focus();
    onRemove(id);
  };
  const entries = items.map((item) => (
    <li
      key={item.id}
      className="flex min-w-0 max-w-full items-center gap-2 rounded-ctl border border-line bg-surface-2 p-1"
    >
      <img
        src={item.thumbnail}
        alt=""
        className="size-8 shrink-0 rounded-ctl border border-line bg-surface object-cover"
      />
      <span className="max-w-40 min-w-0 truncate text-sm text-ink-2">{item.name}</span>
      <button
        type="button"
        aria-label={`Remove ${item.name}`}
        onClick={(event) => {
          removeFrom(event.currentTarget, item.id);
        }}
        className="press focus-ring flex size-7 shrink-0 items-center justify-center rounded-ctl text-ink-3 hover:text-ink"
      >
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  ));
  return (
    <ul aria-label="Attached images" className={cx('flex flex-wrap items-center gap-2', className)}>
      {entries}
      {busy ? <li className="px-1 text-sm text-ink-3">Reading the image</li> : null}
    </ul>
  );
}
