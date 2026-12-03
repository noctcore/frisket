// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Dialog } from './Dialog.tsx';
import { Tooltip } from './Tooltip.tsx';
import { TOOLTIP_DELAY_MS, TOOLTIP_HIDE_DELAY_MS } from './Tooltip.hooks.ts';

describe('Tooltip', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Pointer events are fired by hand: user-event's pointer API stalls under fake timers here.
  it('is hoverable: the pointer can leave the trigger for the tooltip without it closing', () => {
    vi.useFakeTimers();
    render(
      <Tooltip content="Snap to the 8 px grid">
        <button type="button">Snap</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole('button', { name: 'Snap' });
    fireEvent.pointerOver(trigger, { relatedTarget: document.body });
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_DELAY_MS);
    });
    const tooltip = screen.getByRole('tooltip');
    fireEvent.pointerOut(trigger, { relatedTarget: document.body });
    fireEvent.pointerOver(tooltip, { relatedTarget: document.body });
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_HIDE_DELAY_MS * 4);
    });
    expect(screen.getByRole('tooltip').textContent).toBe('Snap to the 8 px grid');
  });

  it('closes shortly after the pointer leaves for good', () => {
    vi.useFakeTimers();
    render(
      <Tooltip content="Snap to the 8 px grid">
        <button type="button">Snap</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole('button', { name: 'Snap' });
    fireEvent.pointerOver(trigger, { relatedTarget: document.body });
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_DELAY_MS);
    });
    fireEvent.pointerOut(trigger, { relatedTarget: document.body });
    expect(screen.queryByRole('tooltip')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(TOOLTIP_HIDE_DELAY_MS);
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('inside a Dialog, Escape closes the tooltip first and only then the dialog', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Export">
        <Tooltip content="Writes a zip">
          <button type="button">Export now</button>
        </Tooltip>
      </Dialog>,
    );
    // Focus starts on Close; Tab reaches the trigger with keyboard focus, which shows the tooltip.
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Export now' }));
    expect(screen.getByRole('tooltip')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
