// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Tabs } from './Tabs.tsx';

const ITEMS = [
  { value: 'direction', label: 'Direction', content: <p>Direction panel</p> },
  { value: 'blocks', label: 'Blocks', content: <p>Blocks panel</p> },
  { value: 'design', label: 'Design', content: <p>Design panel</p> },
] as const;

function setup(value: (typeof ITEMS)[number]['value'] = 'direction') {
  const onChange = vi.fn();
  const user = userEvent.setup();
  render(<Tabs label="Stage" items={ITEMS} value={value} onChange={onChange} />);
  return { onChange, user };
}

describe('Tabs', () => {
  it('names the tab list and links the current tab to its panel', () => {
    setup('blocks');
    expect(screen.getByRole('tablist', { name: 'Stage' })).toBeTruthy();
    const current = screen.getByRole('tab', { name: 'Blocks' });
    expect(current.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(current.getAttribute('aria-controls')).toBe(panel.id);
    expect(panel.getAttribute('aria-labelledby')).toBe(current.id);
    expect(panel.textContent).toBe('Blocks panel');
  });

  it('keeps only the current tab in the tab order, then Tab moves into the panel', async () => {
    const { user } = setup('blocks');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Blocks' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('tabpanel'));
  });

  it('moves focus and selection with the arrow keys, wrapping at both ends', async () => {
    const { user, onChange } = setup('direction');
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Blocks' }));
    expect(onChange).toHaveBeenLastCalledWith('blocks');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('design');
  });

  it('jumps to the first and last tab with Home and End', async () => {
    const { user, onChange } = setup('blocks');
    await user.tab();
    await user.keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('design');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Design' }));
    await user.keyboard('{Home}');
    expect(onChange).toHaveBeenLastCalledWith('direction');
  });

  it('ignores other keys', async () => {
    const { user, onChange } = setup('blocks');
    await user.tab();
    await user.keyboard('{ArrowDown}a');
    expect(onChange).not.toHaveBeenCalled();
  });
});
