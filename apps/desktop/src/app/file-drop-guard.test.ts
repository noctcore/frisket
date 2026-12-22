// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FILE_DRAG_ATTRIBUTE, FILE_DRAG_IDLE_MS, guardFileDrops } from './file-drop-guard.ts';

let stop: () => void;
beforeEach(() => {
  stop = guardFileDrops();
});
afterEach(() => {
  stop();
});

function drag(
  type: string,
  target: EventTarget,
  types: string[],
  cancel = false,
  at = { x: 100, y: 100 },
) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, 'dataTransfer', { value: { types, dropEffect: 'copy' } });
  Object.defineProperty(event, 'relatedTarget', { value: null });
  Object.defineProperty(event, 'clientX', { value: at.x });
  Object.defineProperty(event, 'clientY', { value: at.y });
  if (cancel) {
    target.addEventListener(
      type,
      (e) => {
        e.preventDefault();
      },
      { once: true },
    );
  }
  target.dispatchEvent(event);
  return event;
}

describe('guardFileDrops', () => {
  it('refuses a file dropped outside any drop zone, so the window never opens it', () => {
    const over = drag('dragover', document.body, ['Files']);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer?.dropEffect).toBe('none');
    expect(drag('drop', document.body, ['Files']).defaultPrevented).toBe(true);
  });

  it('leaves a drop zone alone and keeps the cursor of a drag it does not own', () => {
    const zone = document.createElement('div');
    document.body.append(zone);
    const taken = drag('dragover', zone, ['Files'], true);
    expect(taken.dataTransfer?.dropEffect).toBe('copy');
  });

  it('marks the page while a file is over it, so frames let the drag through, and clears it', () => {
    const root = document.documentElement;
    drag('dragenter', document.body, ['Files']);
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(true);
    drag('drop', document.body, ['Files']);
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
    drag('dragenter', document.body, ['Files']);
    drag('dragend', document.body, ['Files']);
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
  });

  it('keeps the frames out of the way while the drag is still inside the window', () => {
    const root = document.documentElement;
    drag('dragover', document.body, ['Files']);
    drag('dragleave', document.body, ['Files'], false, { x: 300, y: 200 });
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(true);
    const { innerWidth } = window;
    drag('dragleave', document.body, ['Files'], false, { x: innerWidth + 1, y: 50 });
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
    drag('dragover', document.body, ['Files']);
    drag('dragleave', document.body, ['Files'], false, { x: 0, y: 50 });
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
  });

  it('cancels a dragged link or address dropped outside any zone, so the window never opens it', () => {
    const over = drag('dragover', document.body, ['text/uri-list', 'text/plain']);
    expect(over.defaultPrevented).toBe(true);
    expect(over.dataTransfer?.dropEffect).toBe('none');
    expect(drag('drop', document.body, ['text/uri-list']).defaultPrevented).toBe(true);
    expect(document.documentElement.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
  });

  it('leaves a drop into a text field or an editable element alone', () => {
    const area = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    editable.append(inner);
    document.body.append(area, editable);
    expect(drag('drop', area, ['text/uri-list']).defaultPrevented).toBe(false);
    expect(drag('drop', inner, ['text/plain']).defaultPrevented).toBe(false);
    expect(drag('dragover', area, ['text/plain']).defaultPrevented).toBe(false);
  });

  it('clears the mark when a file drag stops sending dragover', () => {
    vi.useFakeTimers();
    try {
      const root = document.documentElement;
      drag('dragover', document.body, ['Files']);
      vi.advanceTimersByTime(200);
      drag('dragover', document.body, ['Files']);
      vi.advanceTimersByTime(200);
      expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(true);
      vi.advanceTimersByTime(FILE_DRAG_IDLE_MS);
      expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
