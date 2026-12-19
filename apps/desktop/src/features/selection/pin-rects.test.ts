import { describe, expect, it } from 'vitest';

import { pinKey, pinPlace, PinRectsStore } from './pin-rects.ts';

const STAMP = 'src/sections/Header.tsx:18:9';
const RECT = { x: 1, y: 2, width: 30, height: 10 };
const answer = (rect: typeof RECT | null) => ({
  frisket: 1 as const,
  type: 'pinRects' as const,
  pins: [{ stamp: STAMP, index: 0, rect }],
});

describe('pin rects', () => {
  it('marks a pinned element orphaned only once every proof that answered has lost it', () => {
    const store = new PinRectsStore();
    const key = pinKey(STAMP, 0);
    expect(pinPlace(store.getSnapshot(), key)).toBe('unknown');
    store.report('desktop', answer(null));
    store.report('tablet', answer(RECT));
    expect(pinPlace(store.getSnapshot(), key)).toBe('shown');
    store.report('tablet', answer(null));
    expect(pinPlace(store.getSnapshot(), key)).toBe('orphaned');
    // A reloading proof's answer no longer counts; a hidden proof's neither.
    store.report('tablet', answer(RECT));
    store.keepShown(['desktop']);
    expect(pinPlace(store.getSnapshot(), key)).toBe('orphaned');
    store.forget('desktop');
    expect(pinPlace(store.getSnapshot(), key)).toBe('unknown');
  });

  it('does not notify again for an answer identical to the last one of that proof', () => {
    const store = new PinRectsStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.report('desktop', answer(RECT));
    store.report('desktop', answer({ ...RECT }));
    expect(calls).toBe(1);
    store.report('desktop', answer({ ...RECT, x: 2 }));
    expect(calls).toBe(2);
    store.report('desktop', answer(null));
    store.report('desktop', answer(null));
    expect(calls).toBe(3);
  });
});
