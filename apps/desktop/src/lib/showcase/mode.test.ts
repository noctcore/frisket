import { describe, expect, it } from 'vitest';

import { showcaseMode } from './mode.ts';

const memory = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
};

describe('showcaseMode', () => {
  it('is off without the query and without a kept mode', () => {
    expect(showcaseMode('', memory())).toBeNull();
    expect(showcaseMode('?showcase=sepia', memory())).toBeNull();
  });

  it('reads the theme and whether a proposal waits', () => {
    expect(showcaseMode('?showcase=dark', memory())).toEqual({
      theme: 'dark',
      proposalWaiting: true,
    });
    expect(showcaseMode('?showcase=light&proposal=none', memory())).toEqual({
      theme: 'light',
      proposalWaiting: false,
    });
  });

  it('keeps the mode for the routes after the first, and a new query replaces it', () => {
    const storage = memory();
    showcaseMode('?showcase=dark&proposal=none', storage);
    expect(showcaseMode('', storage)).toEqual({ theme: 'dark', proposalWaiting: false });
    expect(showcaseMode('?showcase=light', storage)).toEqual({
      theme: 'light',
      proposalWaiting: true,
    });
  });

  it('forgets the kept mode when the query names no theme', () => {
    const storage = memory();
    showcaseMode('?showcase=dark', storage);
    expect(showcaseMode('?showcase=sepia', storage)).toBeNull();
    expect(showcaseMode('', storage)).toBeNull();
  });

  it('ignores a kept value that is not a mode', () => {
    const storage = memory();
    storage.setItem('frisket:showcase', '{"theme":"neon"}');
    expect(showcaseMode('', storage)).toBeNull();
    storage.setItem('frisket:showcase', 'not json');
    expect(showcaseMode('', storage)).toBeNull();
  });
});
