// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ModelPicker } from './ModelPicker.tsx';

const MODELS = [
  { id: 'sonnet', displayName: 'Sonnet', isDefault: true },
  { id: 'opus', displayName: 'Opus', isDefault: false },
];

describe('ModelPicker', () => {
  it('lists the models, shows the one in use and reports a change', async () => {
    const onChange = vi.fn();
    render(<ModelPicker models={MODELS} model="opus" locked={false} onChange={onChange} />);
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    expect(select.value).toBe('opus');
    await userEvent.setup().selectOptions(select, 'sonnet');
    expect(onChange).toHaveBeenCalledWith('sonnet');
  });

  it('is held still with a reason when locked', () => {
    render(<ModelPicker models={MODELS} model="sonnet" locked onChange={vi.fn()} />);
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    expect(select.disabled).toBe(true);
    expect(select.title).toBe('Start a new chat to change the model');
  });

  it('takes its name from a visible label when given one', () => {
    render(
      <>
        <span id="lbl">Made with</span>
        <ModelPicker
          models={MODELS}
          model="sonnet"
          locked={false}
          labelledBy="lbl"
          onChange={vi.fn()}
        />
      </>,
    );
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Made with' }).value).toBe(
      'sonnet',
    );
  });

  it('offers only the default with no list, and says it is loading while one is on its way', () => {
    const { rerender } = render(
      <ModelPicker models={[]} model={null} locked={false} onChange={vi.fn()} />,
    );
    expect(screen.getByRole('option', { name: 'Default model' })).toBeTruthy();
    rerender(<ModelPicker models={[]} model={null} locked={false} loading onChange={vi.fn()} />);
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Model' });
    expect(select.disabled).toBe(true);
    expect(screen.getByRole('option', { name: 'Loading models' })).toBeTruthy();
  });
});
