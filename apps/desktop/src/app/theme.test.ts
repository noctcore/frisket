// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { applyTheme } from './theme.ts';

describe('applyTheme', () => {
  it('pins light or dark on the root and hands system back to the OS', () => {
    const root = document.createElement('html');
    applyTheme('dark', root);
    expect(root.getAttribute('data-theme')).toBe('dark');
    applyTheme('light', root);
    expect(root.getAttribute('data-theme')).toBe('light');
    applyTheme('system', root);
    expect(root.hasAttribute('data-theme')).toBe(false);
  });
});
