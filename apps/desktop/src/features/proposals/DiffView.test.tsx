// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FILE_STEP } from './diff-limits.ts';
import { DiffView } from './DiffView.tsx';
import type { DiffFile } from './parse-patch.ts';

const file = (index: number): DiffFile => ({
  path: `app/src/f${String(index)}.ts`,
  oldPath: null,
  change: 'added',
  binary: false,
  hunks: [],
  additions: 1,
  deletions: 0,
  missing: false,
});

describe('DiffView', () => {
  it('renders file rows in batches', () => {
    expect(FILE_STEP).toBe(200);
    const files = Array.from({ length: 12 }, (_, index) => file(index));
    render(<DiffView files={files} label="Changed files" wrap={false} fileStep={10} />);
    const list = screen.getByRole('list', { name: 'Changed files' });
    expect(list.querySelectorAll(':scope > li')).toHaveLength(10);
    expect(screen.getByText('2 more files not shown.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more files' }));
    expect(list.querySelectorAll(':scope > li')).toHaveLength(12);
    expect(screen.queryByText(/more files not shown/)).toBeNull();
  });
});
