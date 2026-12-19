// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';

import { focusScreen, isScreenChange } from './route-focus.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('isScreenChange', () => {
  it('counts a new path, but not the first render, the boot hand-over or a search change', () => {
    expect(isScreenChange('/home', '/settings')).toBe(true);
    expect(isScreenChange(undefined, '/home')).toBe(false);
    expect(isScreenChange('/', '/projects/ledgerly/design')).toBe(false);
    expect(isScreenChange('/settings', '/settings')).toBe(false);
  });

  it('counts leaving the start route after a person was on a screen, such as first boot Continue', () => {
    expect(isScreenChange('/', '/home', '/first-boot')).toBe(true);
    expect(isScreenChange('/', '/onboarding', '/first-boot')).toBe(true);
  });

  it('does not count arriving at the start route, which is only a stop on the way', () => {
    expect(isScreenChange('/first-boot', '/', '/first-boot')).toBe(false);
  });
});

describe('focusScreen', () => {
  it('focuses the h1 inside main and returns its text', () => {
    document.body.innerHTML = '<main id="main" tabindex="-1"><h1 tabindex="-1"> Home </h1></main>';
    expect(focusScreen()).toBe('Home');
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('falls back to the main landmark when the screen has no h1', () => {
    document.body.innerHTML = '<main id="main" tabindex="-1"><p>Loading</p></main>';
    expect(focusScreen()).toBe('');
    expect(document.activeElement?.id).toBe('main');
  });

  it('falls back to the main landmark when the h1 cannot take focus', () => {
    document.body.innerHTML = '<main id="main" tabindex="-1"><h1>Opening</h1></main>';
    expect(focusScreen()).toBe('Opening');
    expect(document.activeElement?.id).toBe('main');
  });

  it('leaves focus alone while a modal dialog is open', () => {
    document.body.innerHTML =
      '<main id="main" tabindex="-1"><h1 tabindex="-1">Home</h1></main><dialog open><button>Keep</button></dialog>';
    const keep = document.querySelector('button');
    keep?.focus();
    expect(focusScreen()).toBe('Home');
    expect(document.activeElement).toBe(keep);
  });
});
