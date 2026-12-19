// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

afterEach(() => {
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
});
