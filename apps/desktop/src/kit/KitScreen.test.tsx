// @vitest-environment happy-dom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { KitScreen } from './KitScreen.tsx';
import { themeFromSearch } from './KitScreen.hooks.ts';

describe('KitScreen', () => {
  it('renders every component in a light and a dark pane', () => {
    render(<KitScreen />);
    expect(screen.getByRole('link', { name: 'Skip to content' }).getAttribute('href')).toBe(
      '#main',
    );
    expect(screen.getByRole('navigation', { name: 'Kit sections' })).toBeTruthy();
    for (const theme of ['Light', 'Dark']) {
      const pane = screen.getByRole('region', { name: `${theme} theme` });
      expect(pane.getAttribute('data-theme')).toBe(theme.toLowerCase());
      const inPane = within(pane);
      expect(inPane.getByRole('button', { name: 'Apply' })).toBeTruthy();
      expect(inPane.getByRole('button', { name: 'New thread' })).toBeTruthy();
      expect(inPane.getByRole('textbox', { name: 'Project name' })).toBeTruthy();
      expect(inPane.getByRole('textbox', { name: 'Reason for allowing' })).toBeTruthy();
      expect(inPane.getByRole('button', { name: 'Landing page', pressed: true })).toBeTruthy();
      expect(inPane.getByRole('radiogroup', { name: 'Proof view' })).toBeTruthy();
      expect(inPane.getByRole('tablist', { name: 'Stage' })).toBeTruthy();
      expect(inPane.getAllByRole('switch')).toHaveLength(3);
      expect(inPane.getAllByRole('progressbar')).toHaveLength(3);
      expect(inPane.getByText('Not logged in')).toBeTruthy();
      expect(inPane.getByRole('button', { name: 'Discard proposal' })).toBeTruthy();
    }
  });

  it('gives every button an accessible name', () => {
    render(<KitScreen />);
    const unnamed = screen
      .getAllByRole('button')
      .filter((button) => (button.getAttribute('aria-label') ?? button.textContent).trim() === '');
    expect(unnamed).toEqual([]);
  });

  it('reads the page theme from the query', () => {
    expect(themeFromSearch('?kit&theme=dark')).toBe('dark');
    expect(themeFromSearch('?kit&theme=light')).toBe('light');
    expect(themeFromSearch('?kit&theme=sepia')).toBe('system');
    expect(themeFromSearch('?kit')).toBe('system');
  });
});
