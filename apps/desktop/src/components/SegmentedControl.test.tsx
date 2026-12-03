// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SegmentedControl } from './SegmentedControl.tsx';

const OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

function setup(value: (typeof OPTIONS)[number]['value'] = 'system') {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(
    <>
      <button type="button">before</button>
      <SegmentedControl label="Theme" options={OPTIONS} value={value} onChange={onChange} />
      <button type="button">after</button>
    </>,
  );
  return { onChange, user };
}

describe('SegmentedControl', () => {
  it('is a named radio group with the value checked', () => {
    setup('light');
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('false');
  });

  it('is one tab stop: Tab enters on the checked segment and leaves after it', async () => {
    const { user } = setup('light');
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Light' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'after' }));
  });

  it('selects with the arrow keys in both directions and wraps', async () => {
    const { user, onChange } = setup('system');
    await user.tab();
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('light');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Light' }));
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('dark');
  });

  it('selects the ends with Home and End, and a segment with a click', async () => {
    const { user, onChange } = setup('light');
    await user.tab();
    await user.tab();
    await user.keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('dark');
    await user.keyboard('{Home}');
    expect(onChange).toHaveBeenLastCalledWith('system');
    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(onChange).toHaveBeenLastCalledWith('dark');
  });
});
