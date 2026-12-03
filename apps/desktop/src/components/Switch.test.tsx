// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Switch } from './Switch.tsx';

function setup(checked: boolean, disabled = false) {
  const onCheckedChange = vi.fn();
  const user = userEvent.setup();
  render(
    <Switch
      label="Propose first"
      description="Edits arrive as proposals."
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
    />,
  );
  return { onCheckedChange, user, control: screen.getByRole('switch', { name: 'Propose first' }) };
}

describe('Switch', () => {
  it('is a named switch that reports its state and description', () => {
    const { control } = setup(true);
    expect(control.getAttribute('aria-checked')).toBe('true');
    const description = document.getElementById(control.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe('Edits arrive as proposals.');
  });

  it('toggles with Space and with Enter from the keyboard', async () => {
    const { user, onCheckedChange, control } = setup(false);
    await user.tab();
    expect(document.activeElement).toBe(control);
    await user.keyboard(' ');
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);
    await user.keyboard('{Enter}');
    expect(onCheckedChange).toHaveBeenCalledTimes(2);
  });

  it('asks to turn off when on', async () => {
    const { user, onCheckedChange, control } = setup(true);
    await user.click(control);
    expect(onCheckedChange).toHaveBeenCalledWith(false);
  });

  it('toggles from its visible label', async () => {
    const { user, onCheckedChange } = setup(false);
    await user.click(screen.getByText('Propose first'));
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('does nothing while disabled', async () => {
    const { user, onCheckedChange, control } = setup(false, true);
    await user.click(control);
    await user.tab();
    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(control);
  });
});
