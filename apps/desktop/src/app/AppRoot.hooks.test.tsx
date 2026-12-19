// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRouteAnnouncement } from './AppRoot.hooks.ts';

interface FakeRouterState {
  status: 'idle' | 'pending';
  resolvedLocation: { pathname: string } | undefined;
}

const { routerState } = vi.hoisted((): { routerState: FakeRouterState } => ({
  routerState: { status: 'idle', resolvedLocation: undefined },
}));

vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: FakeRouterState) => unknown }) =>
    select(routerState),
}));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  routerState.status = 'idle';
  routerState.resolvedLocation = undefined;
});

describe('useRouteAnnouncement', () => {
  it('waits for the router to be idle before moving focus or announcing', () => {
    document.body.innerHTML =
      '<main id="main" tabindex="-1"><h1 tabindex="-1">Settings</h1></main>';
    routerState.resolvedLocation = { pathname: '/home' };
    const { result, rerender } = renderHook(() => useRouteAnnouncement());
    routerState.status = 'pending';
    routerState.resolvedLocation = { pathname: '/settings' };
    rerender();
    expect(document.activeElement).toBe(document.body);
    expect(result.current).toBe('');
    act(() => {
      routerState.status = 'idle';
      rerender();
    });
    expect(document.activeElement?.tagName).toBe('H1');
  });

  function setUp() {
    document.body.innerHTML =
      '<main id="main" tabindex="-1"><h1 tabindex="-1">Settings</h1></main>';
    routerState.resolvedLocation = { pathname: '/home' };
    const view = renderHook(() => useRouteAnnouncement());
    const go = (pathname: string) => {
      act(() => {
        routerState.resolvedLocation = { pathname };
        view.rerender();
      });
    };
    return { ...view, go };
  }

  it('announces the title after the delay', () => {
    const { result, go } = setUp();
    go('/settings');
    expect(result.current).toBe('');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe('Settings');
  });

  it('leaves only the second title when two screen changes land inside the delay', () => {
    const { result, go } = setUp();
    go('/settings');
    act(() => {
      vi.advanceTimersByTime(60);
    });
    const heading = document.querySelector('h1');
    if (heading) heading.textContent = 'Projects';
    go('/projects');
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(result.current).toBe('');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe('Projects');
  });

  it('leaves no timer and no update when unmounted before the delay', () => {
    const { go, unmount } = setUp();
    go('/settings');
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('still announces when a search-only navigation passes through pending inside the delay', () => {
    const { result, go, rerender } = setUp();
    go('/settings');
    act(() => {
      routerState.status = 'pending';
      rerender();
    });
    act(() => {
      routerState.status = 'idle';
      rerender();
    });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe('Settings');
  });
});
