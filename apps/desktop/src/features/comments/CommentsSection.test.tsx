// @vitest-environment happy-dom
import type { ElementComment } from '@frisket/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CommentsView } from './Comments.hooks.ts';
import { CommentsSection } from './CommentsSection.tsx';

const LONG = 'Make the button label shorter and move it to the right of the price. '.repeat(12);

const comment = (id: string, resolvedAt: string | null): ElementComment => ({
  id,
  element: {
    stamp: 'src/sections/Header.tsx:18:9',
    index: 0,
    device: 'desktop',
    tag: 'button',
    component: null,
    text: '',
  },
  text: LONG,
  createdAt: '2026-12-19T10:00:00.000Z',
  sentAt: null,
  resolvedAt,
});

function view(): CommentsView {
  return {
    loaded: true,
    loadError: null,
    error: null,
    open: [{ comment: comment('comment-open-1', null), number: 1, place: 'shown' }],
    resolved: [],
    composer: {} as CommentsView['composer'],
    sender: {
      checked: new Set(['comment-open-1']),
      toggle: vi.fn(),
      sending: false,
      blockedChecked: null,
      send: vi.fn(),
    } as unknown as CommentsView['sender'],
    active: null,
    setActive: vi.fn(),
    resolve: vi.fn(),
    remove: vi.fn(),
  };
}

afterEach(cleanup);

describe('CommentsSection', () => {
  it('shows an open comment in full, because Send sends all of it', () => {
    render(<CommentsSection view={view()} />);
    const text = screen.getByText(LONG.trim(), { exact: false }).closest('p');
    expect(text?.textContent).toContain(LONG.trim());
    expect(text?.className).not.toContain('line-clamp');
  });
});
