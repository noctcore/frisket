import { type ClipboardEvent, type DragEvent, useCallback, useRef, useState } from 'react';

import { TURN_IMAGES_MAX, type TurnImage } from '@frisket/contracts';

import { AttachRefused, convertImageFile } from './convert.ts';
import { imageRoom, tooManyNote, unreadableNote } from './limits.ts';

/** A picture attached to a message that is not sent yet. */
export interface Attachment {
  readonly id: string;
  readonly name: string;
  /** A small data URL to show in the row and, once sent, in the transcript. */
  readonly thumbnail: string;
  /** What the turn carries: a PNG the wire's own header check accepts. */
  readonly image: TurnImage;
}

/** Events a field takes to receive pictures by paste. */
export interface PasteTarget {
  readonly onPaste: (event: ClipboardEvent<HTMLElement>) => void;
}

/** Events an area takes to receive pictures dropped on it. */
export interface DropTarget {
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void;
  readonly onDragLeave: (event: DragEvent<HTMLElement>) => void;
  readonly onDrop: (event: DragEvent<HTMLElement>) => void;
}

/** Everything a prompt field needs to take pictures: paste, drop, a picker and the row. */
export interface AttachmentControls {
  readonly items: readonly Attachment[];
  /** Pictures being read and scaled down; sending waits for them. */
  readonly busy: boolean;
  /** Why the last picture or pictures were not taken, or null. */
  readonly notice: string | null;
  /** How many more pictures fit. */
  readonly room: number;
  /** A picture is being dragged over the drop area. */
  readonly dragging: boolean;
  readonly add: (files: readonly File[]) => void;
  readonly remove: (id: string) => void;
  /** Empties the row (after the message went out) and remembers what it held for `restore`. */
  readonly clear: () => void;
  /** Puts back pictures a refused message took along, or those `clear` last held. */
  readonly restore: (items?: readonly Attachment[]) => void;
  /** Keeps `items` for a later `restore()` (a message sent for the person, say). */
  readonly remember: (items: readonly Attachment[]) => void;
  readonly pasteTarget: PasteTarget;
  readonly dropTarget: DropTarget;
}

/** Ids are unique across every prompt box, so pictures moved between them never collide. */
let lastId = 0;
const ID_PREFIX = 'attachment-';
const orderOf = (item: Attachment): number => Number(item.id.slice(ID_PREFIX.length));

const hasFiles = (event: DragEvent<HTMLElement>): boolean =>
  event.dataTransfer.types.includes('Files');

/**
 * The pictures attached to one prompt. `reserved` is how many of the turn's images something
 * else already holds (a selection's crop), so the two together never pass the turn's limit.
 * Every file is checked by its bytes and rescaled to a PNG (convert.ts) before it shows.
 */
export function useAttachments(reserved = 0): AttachmentControls {
  const [items, setItems] = useState<readonly Attachment[]>([]);
  const [pending, setPending] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // What is attached or being read, kept in a ref so several files in one go count together.
  const taken = useRef(0);
  const reading = useRef(0);
  const last = useRef<readonly Attachment[]>([]);

  const add = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) return;
      const room = imageRoom(taken.current, reserved);
      const accepted = files.slice(0, room);
      taken.current += accepted.length;
      reading.current += accepted.length;
      const skipped = files.length - accepted.length;
      setNotice(skipped > 0 ? tooManyNote(skipped, reserved) : null);
      setPending((count) => count + accepted.length);
      const notes: string[] = skipped > 0 ? [tooManyNote(skipped, reserved)] : [];
      const reads = accepted.map((file) => {
        // The id is taken now, so pictures show in the order they came, whichever is read first.
        lastId += 1;
        const id = `${ID_PREFIX}${String(lastId)}`;
        return convertImageFile(file)
          .then((converted) => {
            setItems((current) =>
              [...current, { id, ...converted }].sort((a, b) => orderOf(a) - orderOf(b)),
            );
          })
          .catch((error: unknown) => {
            taken.current -= 1;
            notes.push(
              error instanceof AttachRefused ? error.message : unreadableNote(file.name || 'Image'),
            );
          })
          .finally(() => {
            reading.current -= 1;
            setPending((count) => count - 1);
          });
      });
      // One notice for the whole batch, naming every file that was left out.
      void Promise.all(reads).then(() => {
        if (notes.length > 0) setNotice(notes.join(' '));
      });
    },
    [reserved],
  );

  const remove = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
    taken.current = Math.max(0, taken.current - 1);
    setNotice(null);
  }, []);

  const clear = useCallback(() => {
    setItems((current) => {
      last.current = current;
      return [];
    });
    // Pictures still being read stay counted: they will land in the row after this.
    taken.current = reading.current;
    setNotice(null);
  }, []);

  const remember = useCallback((list: readonly Attachment[]) => {
    last.current = list;
  }, []);

  const restore = useCallback(
    (back?: readonly Attachment[]) => {
      const list = back ?? last.current;
      if (list.length === 0) return;
      setItems((current) => {
        const merged = [...list, ...current].slice(0, TURN_IMAGES_MAX - reserved);
        taken.current = merged.length + reading.current;
        return merged;
      });
    },
    [reserved],
  );

  const pasteTarget: PasteTarget = {
    onPaste: (event) => {
      const files = Array.from(event.clipboardData.files);
      if (files.length === 0) return;
      add(files);
      // A picture alone is taken; text that came with it still pastes as it always did.
      if (event.clipboardData.getData('text/plain') === '') event.preventDefault();
    },
  };

  const dropTarget: DropTarget = {
    onDragOver: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      add(Array.from(event.dataTransfer.files));
    },
  };

  return {
    items,
    busy: pending > 0,
    notice,
    room: imageRoom(items.length + pending, reserved),
    dragging,
    add,
    remove,
    clear,
    restore,
    remember,
    pasteTarget,
    dropTarget,
  };
}
