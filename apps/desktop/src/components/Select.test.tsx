// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Select } from './Select.tsx';

const OPTIONS = [
  { value: '', label: 'Provider default' },
  { value: 'opus', label: 'Opus' },
  { value: 'haiku', label: 'Haiku' },
];

describe('Select', () => {
  it('is a combobox named by its label, with its hint as the description', () => {
    render(<Select label="Model" hint="Used for new projects." options={OPTIONS} />);
    const select = screen.getByRole('combobox', { name: 'Model' });
    const hint = document.getElementById(select.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe('Used for new projects.');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Provider default',
      'Opus',
      'Haiku',
    ]);
  });

  it('reports the chosen value, picked from the keyboard', async () => {
    const onChange = vi.fn<(value: string) => void>();
    render(
      <Select
        label="Model"
        options={OPTIONS}
        defaultValue=""
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />,
    );
    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Model' }));
    await user.selectOptions(document.activeElement as HTMLSelectElement, 'haiku');
    expect(onChange).toHaveBeenLastCalledWith('haiku');
  });

  it('marks itself invalid and points at the error', () => {
    render(<Select label="Model" error="That model is gone." options={OPTIONS} />);
    const select = screen.getByRole('combobox', { name: 'Model' });
    expect(select.getAttribute('aria-invalid')).toBe('true');
    const ids = (select.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain(
      'That model is gone.',
    );
  });
});
