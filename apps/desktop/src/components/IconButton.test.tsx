// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { IconButton } from './IconButton.tsx';

const ICON = <svg data-testid="icon" />;

describe('IconButton', () => {
  it('takes its accessible name from the required label and hides the icon', () => {
    render(<IconButton label="New thread" icon={ICON} />);
    const button = screen.getByRole('button', { name: 'New thread' });
    expect(button.getAttribute('type')).toBe('button');
    expect(screen.getByTestId('icon').parentElement?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows the label as a tooltip on keyboard focus without describing itself twice', async () => {
    const user = userEvent.setup();
    render(<IconButton label="Copy" icon={ICON} />);
    await user.tab();
    expect(screen.getByRole('tooltip').textContent).toBe('Copy');
    expect(screen.getByRole('button', { name: 'Copy' }).hasAttribute('aria-describedby')).toBe(
      false,
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('passes clicks through', async () => {
    const onClick = vi.fn();
    render(<IconButton label="Delete" icon={ICON} onClick={onClick} tooltip={false} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Delete' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('cannot be built without a label (checked by tsc)', () => {
    // @ts-expect-error the label is required: an icon alone names nothing
    const unnamed = <IconButton icon={ICON} />;
    // @ts-expect-error an empty props object is no better
    const bare = <IconButton />;
    expect([unnamed, bare]).toHaveLength(2);
  });
});

describe('IconButton label warning', () => {
  it('warns in dev when the label is empty or blank, and not otherwise', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { rerender } = render(<IconButton label="Copy" icon={ICON} />);
    expect(warn).not.toHaveBeenCalled();
    rerender(<IconButton label="  " icon={ICON} />);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('no accessible name');
    warn.mockRestore();
  });
});
