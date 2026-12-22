// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { useStickToBottom } from './ScrollToLatest.hooks.ts';
import { ScrollToLatest } from './ScrollToLatest.tsx';

function List({ items }: { readonly items: number }) {
  const { ref, atEnd, toEnd } = useStickToBottom(items);
  const rows = Array.from({ length: items }, (_, index) => <p key={index}>Row {index}</p>);
  return (
    <div ref={ref} tabIndex={0} aria-label="List" role="region">
      {rows}
      <ScrollToLatest atEnd={atEnd} onClick={toEnd} />
    </div>
  );
}

/** Gives the list a fixed size, since happy-dom does no layout. */
function size(element: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(element, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(element, 'clientHeight', { value: clientHeight, configurable: true });
}

describe('ScrollToLatest', () => {
  it('appears once the person scrolls up, and takes them back to the end', async () => {
    const user = userEvent.setup();
    render(<List items={3} />);
    const list = screen.getByRole('region', { name: 'List' });
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
    size(list, 1000, 200);
    list.scrollTop = 100;
    list.dispatchEvent(new Event('scroll'));
    const jump = await screen.findByRole('button', { name: 'Jump to latest' });
    await user.click(jump);
    expect([
      screen.queryByRole('button', { name: 'Jump to latest' }),
      list.scrollTop,
      document.activeElement,
    ]).toEqual([null, 1000, list]);
  });

  it('stays pinned while it glides to the end, and keeps up with text streaming in', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<List items={3} />);
    const list = screen.getByRole('region', { name: 'List' });
    size(list, 1000, 200);
    list.scrollTop = 100;
    list.dispatchEvent(new Event('scroll'));
    await user.click(await screen.findByRole('button', { name: 'Jump to latest' }));
    // A step of the smooth scroll, not at the end yet, while a new row streams in.
    list.scrollTop = 500;
    list.dispatchEvent(new Event('scroll'));
    size(list, 1400, 200);
    rerender(<List items={4} />);
    expect([screen.queryByRole('button', { name: 'Jump to latest' }), list.scrollTop]).toEqual([
      null,
      1400,
    ]);
  });

  it('lets the person scroll up again with the wheel mid-glide, with no scrollend', async () => {
    const user = userEvent.setup();
    render(<List items={3} />);
    const list = screen.getByRole('region', { name: 'List' });
    size(list, 1000, 200);
    list.scrollTop = 100;
    list.dispatchEvent(new Event('scroll'));
    await user.click(await screen.findByRole('button', { name: 'Jump to latest' }));
    list.dispatchEvent(new Event('wheel'));
    list.scrollTop = 300;
    list.dispatchEvent(new Event('scroll'));
    const jump = await screen.findByRole('button', { name: 'Jump to latest' });
    expect([jump.textContent, list.scrollTop]).toEqual(['Jump to latest', 300]);
  });

  it('stops ignoring scroll events a second after the glide began', () => {
    vi.useFakeTimers();
    try {
      render(<List items={3} />);
      const list = screen.getByRole('region', { name: 'List' });
      size(list, 1000, 200);
      list.scrollTop = 100;
      act(() => {
        list.dispatchEvent(new Event('scroll'));
      });
      fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }));
      vi.advanceTimersByTime(1000);
      list.scrollTop = 300;
      act(() => {
        list.dispatchEvent(new Event('scroll'));
      });
      const jump = screen.getByRole('button', { name: 'Jump to latest' });
      expect([jump.textContent, list.scrollTop]).toEqual(['Jump to latest', 300]);
    } finally {
      vi.useRealTimers();
    }
  });
});
