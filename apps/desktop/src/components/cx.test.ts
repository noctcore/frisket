import { describe, expect, it } from 'vitest';

import { cx } from './cx.ts';

describe('cx', () => {
  it('skips false, null, undefined and empty parts', () => {
    expect(cx('a', false, null, undefined, '', 'b')).toBe('a b');
  });

  it('lets a later token colour override an earlier one while the size survives', () => {
    expect(cx('text-sm text-ink-3', 'text-ink')).toBe('text-sm text-ink');
    expect(cx('text-mono text-ink-3', 'text-ink-2')).toBe('text-mono text-ink-2');
  });

  it('lets a later size override an earlier one while the token colour survives', () => {
    expect(cx('text-sm text-ink-3', 'text-lg')).toBe('text-ink-3 text-lg');
    expect(cx('h-9 px-4', 'h-8 px-3')).toBe('h-8 px-3');
  });

  it('keeps token radii, shadows and backgrounds in their own groups', () => {
    expect(cx('rounded-ctl shadow-panel bg-surface', 'rounded-pill')).toBe(
      'shadow-panel bg-surface rounded-pill',
    );
    expect(cx('bg-surface border-line', 'bg-surface-2')).toBe('border-line bg-surface-2');
  });

  it('treats .mono as a family plus size class', () => {
    expect(cx('text-sm font-sans text-ink-3', 'mono')).toBe('text-ink-3 mono');
    expect(cx('mono text-ink-3', 'text-md')).toBe('text-ink-3 text-md');
  });
});
