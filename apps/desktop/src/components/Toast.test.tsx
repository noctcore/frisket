// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog.tsx';
import { ToastItem, ToastProvider } from './Toast.tsx';
import { TOAST_DURATION_MS, TOAST_LIMIT, toastReducer, useToast } from './Toast.hooks.ts';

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

describe('ToastProvider', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function Demo({ open }: { readonly open: boolean }) {
    const toast = useToast();
    return (
      <>
        <button type="button" onClick={() => toast.show({ title: 'Saved', action: ACTION })}>
          Notify
        </button>
        <Dialog open={open} onClose={vi.fn()} title="Settings">
          <button type="button" onClick={() => toast.show({ title: 'Copied' })}>
            Copy
          </button>
        </Dialog>
      </>
    );
  }
  const ACTION = { label: 'Undo', onAction: vi.fn() };

  it('announces politely without re-reading the whole stack', async () => {
    render(
      <ToastProvider>
        <Demo open={false} />
      </ToastProvider>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Notify' }));
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.getAttribute('aria-atomic')).toBe('false');
    expect(region.textContent).toContain('Saved');
  });

  it('moves into an open modal Dialog so its toasts stay reachable, and back out on close', async () => {
    const user = userEvent.setup();
    const view = render(
      <ToastProvider>
        <Demo open />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog.contains(screen.getByRole('status'))).toBe(true);
    expect(dialog.contains(screen.getByRole('button', { name: 'Dismiss' }))).toBe(true);
    view.rerender(
      <ToastProvider>
        <Demo open={false} />
      </ToastProvider>,
    );
    expect(screen.getByRole('status').textContent).toContain('Copied');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the same toast, and its dismiss timer, when a modal opens over it', () => {
    vi.useFakeTimers();
    function Late({ open }: { readonly open: boolean }) {
      const toast = useToast();
      return (
        <>
          <button type="button" onClick={() => toast.show({ title: 'Saved' })}>
            Save
          </button>
          <Dialog open={open} onClose={vi.fn()} title="Settings">
            <p>Body</p>
          </Dialog>
        </>
      );
    }
    const view = render(
      <ToastProvider>
        <Late open={false} />
      </ToastProvider>,
    );
    act(() => {
      screen.getByRole('button', { name: 'Save' }).click();
    });
    const before = screen.getByText('Saved').closest('li');
    act(() => {
      vi.advanceTimersByTime(TOAST_DURATION_MS - 1000);
    });
    view.rerender(
      <ToastProvider>
        <Late open />
      </ToastProvider>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    const after = screen.getByText('Saved').closest('li');
    expect(dialog.contains(after)).toBe(true);
    expect(after).toBe(before);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('Saved')).toBeNull();
  });
});
