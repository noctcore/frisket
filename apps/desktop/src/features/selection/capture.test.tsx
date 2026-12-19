// @vitest-environment happy-dom
import type { ProofSelectMessage } from '@frisket/contracts';
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CAPTURE_NOTES, CAPTURE_TIMEOUT_MS, useProofSelection } from './selection.hooks.ts';
import { SelectionStore } from './selection-store.ts';

const SRC = 'http://127.0.0.1:5199/';
const SELECT: ProofSelectMessage = {
  frisket: 1,
  type: 'select',
  stamp: 'src/sections/Hero.tsx:42:7',
  index: 0,
  tag: 'a',
  component: null,
  rect: { x: 0, y: 0, width: 120, height: 40 },
  text: 'Open an account',
  styles: [],
};

function setup() {
  const store = new SelectionStore();
  const hook = renderHook(() => useProofSelection(SRC, 'ledgerly', ['desktop'], store));
  const frame = document.createElement('iframe');
  const target = { postMessage: vi.fn() };
  Object.defineProperty(frame, 'contentWindow', { value: target, configurable: true });
  act(() => {
    hook.result.current.frameRef('desktop')(frame);
  });
  store.select('desktop', SELECT);
  const selection = store.getSnapshot().selection;
  if (selection === null) throw new Error('not selected');
  return { store, hook, target, selection };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('capture', () => {
  it('goes without the crop when the proof does not answer in time', async () => {
    vi.useFakeTimers();
    const { hook, target, selection } = setup();
    const outcome = hook.result.current.capture(selection);
    expect(target.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'capture', stamp: selection.stamp }),
      'http://127.0.0.1:5199',
    );
    vi.advanceTimersByTime(CAPTURE_TIMEOUT_MS);
    await expect(outcome).resolves.toEqual({ kind: 'none', note: CAPTURE_NOTES.timeout });
  });

  it('asks nobody when no shown proof has the element, or the preview is closed', async () => {
    const { hook, store, target, selection } = setup();
    store.forget('desktop');
    await expect(hook.result.current.capture(selection)).resolves.toEqual({
      kind: 'none',
      note: CAPTURE_NOTES.hidden,
    });
    act(() => {
      hook.result.current.frameRef('desktop')(null);
    });
    await expect(hook.result.current.capture(selection)).resolves.toEqual({
      kind: 'none',
      note: CAPTURE_NOTES.closed,
    });
    const captures = target.postMessage.mock.calls.filter(
      ([message]) => (message as { type?: string }).type === 'capture',
    );
    expect(captures).toEqual([]);
  });
});
