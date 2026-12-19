import type { ProofRectMessage, ProofSelectMessage } from '@frisket/contracts';
import { describe, expect, it } from 'vitest';

import { SelectionStore } from './selection-store.ts';
import { elementKind } from './selection-text.ts';

const STAMP = 'src/sections/Hero.tsx:42:7';
const select: ProofSelectMessage = {
  frisket: 1,
  type: 'select',
  stamp: STAMP,
  index: 1,
  tag: 'a',
  component: 'Hero',
  rect: { x: 10, y: 20, width: 120, height: 40 },
  text: 'Open an account',
  styles: [{ name: 'font-size', value: '14px' }],
};
const rect = (patch: Partial<ProofRectMessage> = {}): ProofRectMessage => ({
  frisket: 1,
  type: 'rect',
  stamp: STAMP,
  index: 1,
  rect: { x: 4, y: 8, width: 90, height: 40 },
  text: 'Open an account',
  ...patch,
});

describe('SelectionStore', () => {
  it('maps the stamp to its file, line and project path through the shared parser', () => {
    const store = new SelectionStore();
    expect(store.select('desktop', select)).toBe(true);
    const { selection, rects } = store.getSnapshot();
    expect(selection).toMatchObject({
      stamp: STAMP,
      index: 1,
      source: { file: 'src/sections/Hero.tsx', line: 42, column: 7 },
      path: 'app/src/sections/Hero.tsx',
      device: 'desktop',
    });
    expect(rects.get('desktop')).toEqual(select.rect);
  });

  it('refuses a stamp that is not a safe project path', () => {
    const store = new SelectionStore();
    expect(store.select('desktop', { ...select, stamp: '../secret.tsx:1:1' })).toBe(false);
    expect(store.getSnapshot().selection).toBeNull();
  });

  it('records where each proof shows the element and drops answers about an older selection', () => {
    const store = new SelectionStore();
    store.select('desktop', select);
    store.reportRect('mobile', rect());
    store.reportRect('tablet', rect({ index: 0 }));
    store.reportRect('tablet', rect({ stamp: 'src/App.tsx:1:1' }));
    expect([...store.getSnapshot().rects.keys()]).toEqual(['desktop', 'mobile']);
  });

  it('survives a hot reload while a proof still has the stamp', () => {
    const store = new SelectionStore();
    store.select('desktop', select);
    store.reportRect('mobile', rect());
    // The hot reload: the desktop proof lost the element, the mobile one still has it (moved).
    store.reportRect('desktop', rect({ rect: null }));
    store.reportRect('mobile', rect({ rect: { x: 4, y: 60, width: 90, height: 44 } }));
    expect(store.getSnapshot().selection?.stamp).toBe(STAMP);
    expect(store.getSnapshot().rects.get('desktop')).toBeNull();
  });

  it('takes the new text from the picked proof after a hot reload', () => {
    const store = new SelectionStore();
    store.select('desktop', select);
    store.reportRect('mobile', rect({ text: 'From another proof' }));
    expect(store.getSnapshot().selection?.text).toBe('Open an account');
    store.reportRect('desktop', rect({ text: 'Open an account today' }));
    expect(store.getSnapshot().selection?.text).toBe('Open an account today');
  });

  it('clears once no proof that answered has the stamp any more', () => {
    const store = new SelectionStore();
    let changes = 0;
    store.subscribe(() => {
      changes += 1;
    });
    store.select('desktop', select);
    store.reportRect('mobile', rect());
    store.reportRect('mobile', rect({ rect: null }));
    expect(store.getSnapshot().selection).not.toBeNull();
    store.reportRect('desktop', rect({ rect: null }));
    expect(store.getSnapshot().selection).toBeNull();
    expect(changes).toBe(4);
  });

  it('forgets a proof that left the canvas', () => {
    const store = new SelectionStore();
    store.select('desktop', select);
    store.reportRect('mobile', rect());
    store.forget('desktop');
    expect([...store.getSnapshot().rects.keys()]).toEqual(['mobile']);
    store.clear();
    expect(store.getSnapshot()).toEqual({ selection: null, rects: new Map() });
  });

  it('keeps a selection only the reloading proof shows until that proof answers again', () => {
    const store = new SelectionStore();
    store.select('desktop', select);
    store.reportRect('tablet', rect({ rect: null }));
    store.reportRect('mobile', rect({ rect: null }));
    store.forget('desktop');
    expect(store.getSnapshot().selection?.stamp).toBe(STAMP);
    store.reportRect('desktop', rect());
    expect(store.getSnapshot().rects.get('desktop')).toEqual(rect().rect);
  });

  it('drops a hidden proof, so the selection clears when the shown proofs lose the stamp', () => {
    const store = new SelectionStore();
    store.select('desktop', select);
    store.reportRect('tablet', rect());
    store.reportRect('mobile', rect());
    // Mobile is hidden: its last answer no longer counts.
    store.keepShown(['desktop', 'tablet']);
    expect([...store.getSnapshot().rects.keys()]).toEqual(['desktop', 'tablet']);
    store.reportRect('desktop', rect({ rect: null }));
    store.reportRect('tablet', rect({ rect: null }));
    expect(store.getSnapshot().selection).toBeNull();
  });

  it('does not notify for an answer that changes nothing', () => {
    const store = new SelectionStore();
    store.select('desktop', select);
    store.reportRect('mobile', rect());
    let changes = 0;
    store.subscribe(() => {
      changes += 1;
    });
    store.reportRect('mobile', rect());
    store.reportRect('desktop', rect({ rect: { ...select.rect } }));
    store.keepShown(['desktop', 'mobile']);
    expect(changes).toBe(0);
    store.reportRect('mobile', rect({ rect: { x: 4, y: 9, width: 90, height: 40 } }));
    expect(changes).toBe(1);
  });
});

describe('elementKind', () => {
  it('names known tags in words and leaves any other tag as it is', () => {
    expect(
      ['a', 'h2', 'div', 'constructor', 'toString', '__proto__', 'my-card'].map(elementKind),
    ).toEqual(['Link', 'Heading', 'Box', 'constructor', 'toString', '__proto__', 'my-card']);
  });
});
