import { DEFAULT_PROOF_DEVICES } from '@frisket/core';
import { describe, expect, it } from 'vitest';

import {
  EMPTY_LAYOUT,
  type LayoutStorage,
  moveDevice,
  placeDevices,
  readLayout,
  setZoom,
  toggleHidden,
  writeLayout,
} from './proof-layout.ts';

function memoryStorage(): LayoutStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

const ids = (layout = EMPTY_LAYOUT) =>
  placeDevices(DEFAULT_PROOF_DEVICES, layout).map((placed) => placed.device.id);

describe('proof layout', () => {
  it('shows desktop, tablet and mobile at 1440, 820 and 390 px by default, all in Fit', () => {
    const placed = placeDevices(DEFAULT_PROOF_DEVICES, EMPTY_LAYOUT);
    expect(
      placed.map(({ device, hidden, zoom }) => [device.id, device.width, hidden, zoom]),
    ).toEqual([
      ['desktop', 1440, false, 'fit'],
      ['tablet', 820, false, 'fit'],
      ['mobile', 390, false, 'fit'],
    ]);
  });

  it('reorders, skipping hidden frames, and keeps unknown and new devices sensible', () => {
    const hidden = toggleHidden(EMPTY_LAYOUT, 'tablet');
    const moved = moveDevice(placeDevices(DEFAULT_PROOF_DEVICES, hidden), hidden, 'mobile', -1);
    expect(ids(moved)).toEqual(['mobile', 'tablet', 'desktop']);
    expect(ids({ ...EMPTY_LAYOUT, order: ['gone', 'mobile'] })).toEqual([
      'mobile',
      'desktop',
      'tablet',
    ]);
    const first = placeDevices(DEFAULT_PROOF_DEVICES, EMPTY_LAYOUT);
    expect(moveDevice(first, EMPTY_LAYOUT, 'desktop', -1)).toBe(EMPTY_LAYOUT);
  });

  it('keeps zoom, hidden frames and order across a restart', () => {
    const storage = memoryStorage();
    let layout = setZoom(EMPTY_LAYOUT, 'desktop', 0.5);
    layout = toggleHidden(layout, 'tablet');
    layout = moveDevice(placeDevices(DEFAULT_PROOF_DEVICES, layout), layout, 'mobile', -1);
    writeLayout('ledgerly', layout, storage);
    // A restart reads the same storage with nothing in memory.
    const restored = readLayout('ledgerly', storage);
    expect(restored).toEqual(layout);
    expect(readLayout('atlas', storage)).toEqual(EMPTY_LAYOUT);
    expect(toggleHidden(restored, 'tablet').hidden).toEqual([]);
  });

  it('drops a saved layout that no longer parses, and zooms it does not offer', () => {
    const storage = memoryStorage();
    storage.setItem('frisket:proofs:ledgerly', '{not json');
    expect(readLayout('ledgerly', storage)).toEqual(EMPTY_LAYOUT);
    storage.setItem(
      'frisket:proofs:ledgerly',
      JSON.stringify({ order: ['mobile', 3], hidden: 'tablet', zoom: { desktop: 7, mobile: 0.5 } }),
    );
    expect(readLayout('ledgerly', storage)).toEqual({
      order: ['mobile'],
      hidden: [],
      zoom: { mobile: 0.5 },
    });
  });
});
