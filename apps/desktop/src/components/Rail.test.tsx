// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Rail } from './Rail.tsx';

const CORE = [
  { id: 'pages', label: 'Pages', icon: <svg /> },
  { id: 'tokens', label: 'Tokens', icon: <svg /> },
];

describe('Rail', () => {
  it('is a named navigation with visible labels and the current item marked', async () => {
    const onSelect = vi.fn();
    render(
      <Rail
        label="Stage panels"
        core={CORE}
        stage={[{ id: 'checks', label: 'Checks', icon: <svg /> }]}
        current="tokens"
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole('navigation', { name: 'Stage panels' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tokens' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(screen.getByRole('button', { name: 'Pages' }).hasAttribute('aria-current')).toBe(false);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Checks' }));
    expect(onSelect).toHaveBeenCalledWith('checks');
  });

  it('names a short label in full and draws a dashed item for a proposal', () => {
    render(
      <Rail
        label="Panels"
        core={CORE}
        footer={[
          {
            id: 'review',
            label: 'Review',
            icon: <svg />,
            description: 'the waiting proposal',
            dashed: true,
          },
        ]}
        current="pages"
        onSelect={vi.fn()}
      />,
    );
    const review = screen.getByRole('button', { name: 'Review the waiting proposal' });
    expect(review.className).toContain('border-dashed');
  });
});
