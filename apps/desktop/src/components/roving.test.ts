import { describe, expect, it } from 'vitest';

import { nextIndex } from './roving.ts';

describe('nextIndex', () => {
  it('steps and wraps horizontally', () => {
    expect(nextIndex('ArrowRight', 0, 3)).toBe(1);
    expect(nextIndex('ArrowRight', 2, 3)).toBe(0);
    expect(nextIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(nextIndex('Home', 2, 3)).toBe(0);
    expect(nextIndex('End', 0, 3)).toBe(2);
  });

  it('uses up and down when vertical, and ignores the other axis', () => {
    expect(nextIndex('ArrowDown', 0, 3, 'vertical')).toBe(1);
    expect(nextIndex('ArrowUp', 0, 3, 'vertical')).toBe(2);
    expect(nextIndex('ArrowRight', 0, 3, 'vertical')).toBeNull();
    expect(nextIndex('ArrowDown', 0, 3)).toBeNull();
  });

  it('returns null for an empty group or another key', () => {
    expect(nextIndex('ArrowRight', 0, 0)).toBeNull();
    expect(nextIndex('a', 0, 3)).toBeNull();
  });
});
