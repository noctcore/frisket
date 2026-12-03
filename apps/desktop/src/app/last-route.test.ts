import { describe, expect, it } from 'vitest';

import { readLastRoute, type RouteStorage, writeLastRoute } from './last-route.ts';

function memory(): RouteStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('last route per project', () => {
  it('round trips per project without mixing projects up', () => {
    const storage = memory();
    writeLastRoute('ledgerly', { stage: 'design', panel: 'checks' }, storage);
    writeLastRoute('fieldwork', { stage: 'direction', panel: 'palette' }, storage);
    expect(readLastRoute('ledgerly', storage)).toEqual({ stage: 'design', panel: 'checks' });
    expect(readLastRoute('fieldwork', storage)).toEqual({ stage: 'direction', panel: 'palette' });
    expect(readLastRoute('northmere', storage)).toBeNull();
  });

  it('ignores garbage and unknown stages, and falls back to the default panel', () => {
    const storage = memory();
    storage.setItem('frisket:last-route:a', 'not json');
    storage.setItem('frisket:last-route:b', JSON.stringify({ stage: 'launch' }));
    storage.setItem('frisket:last-route:c', JSON.stringify({ stage: 'export', panel: 'palette' }));
    expect(readLastRoute('a', storage)).toBeNull();
    expect(readLastRoute('b', storage)).toBeNull();
    expect(readLastRoute('c', storage)).toEqual({ stage: 'export', panel: 'pages' });
  });

  it('fails softly when storage throws or is missing', () => {
    const throwing: RouteStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(readLastRoute('x', throwing)).toBeNull();
    expect(() => {
      writeLastRoute('x', { stage: 'blocks', panel: 'library' }, throwing);
    }).not.toThrow();
    expect(readLastRoute('x', null)).toBeNull();
  });
});
