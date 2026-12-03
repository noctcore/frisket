// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ToastItem } from './Toast.tsx';
import { TOAST_DURATION_MS, TOAST_LIMIT, toastReducer } from './Toast.hooks.ts';

describe('toastReducer', () => {
  it('appends, keeps at most TOAST_LIMIT and dismisses by id', () => {
    let toasts = toastReducer([], { type: 'show', toast: { id: 1, title: 'one' } });
    for (let id = 2; id <= TOAST_LIMIT + 1; id += 1) {
      toasts = toastReducer(toasts, { type: 'show', toast: { id, title: String(id) } });
    }
    expect(toasts.map((toast) => toast.id)).toEqual([2, 3, 4]);
    expect(toastReducer(toasts, { type: 'dismiss', id: 3 }).map((toast) => toast.id)).toEqual([
      2, 4,
    ]);
  });
});

describe('ToastItem', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('dismisses itself after the duration', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<ToastItem toast={{ id: 7, title: 'Applied' }} onDismiss={onDismiss} />);
    act(() => {
      vi.advanceTimersByTime(TOAST_DURATION_MS - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledWith(7);
  });

  it('stays while it offers an action, so nobody races a timer to use it', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(
      <ToastItem
        toast={{
          id: 8,
          title: 'Gate blocked',
          tone: 'fail',
          action: { label: 'Open', onAction: vi.fn() },
        }}
        onDismiss={onDismiss}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(TOAST_DURATION_MS * 3);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Open' })).toBeTruthy();
  });
});
