// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FILE_DRAG_ATTRIBUTE, guardFileDrops } from './file-drop-guard.ts';

let stop: () => void;
beforeEach(() => {
  stop = guardFileDrops();
});
afterEach(() => {
  stop();
});

function drag(type: string, target: EventTarget, types: string[], cancel = false) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, 'dataTransfer', { value: { types, dropEffect: 'copy' } });
  Object.defineProperty(event, 'relatedTarget', { value: null });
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

  it('leaves a drop zone alone and ignores drags that carry no file', () => {
    const zone = document.createElement('div');
    document.body.append(zone);
    const taken = drag('dragover', zone, ['Files'], true);
    expect(taken.dataTransfer?.dropEffect).toBe('copy');
    const text = drag('dragover', document.body, ['text/plain']);
    expect(text.defaultPrevented).toBe(false);
    expect(drag('drop', document.body, ['text/plain']).defaultPrevented).toBe(false);
  });

  it('marks the page while a file is over it, so frames let the drag through, and clears it', () => {
    const root = document.documentElement;
    drag('dragenter', document.body, ['Files']);
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(true);
    drag('drop', document.body, ['Files']);
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
    drag('dragenter', document.body, ['Files']);
    drag('dragleave', document.body, ['Files']);
    expect(root.hasAttribute(FILE_DRAG_ATTRIBUTE)).toBe(false);
  });
});
