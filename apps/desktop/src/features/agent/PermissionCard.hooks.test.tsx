// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useLastCall, useSecondsLeft } from './PermissionCard.hooks.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('useSecondsLeft', () => {
  it('counts down once a second from the deadline and stops at zero', () => {
    vi.useFakeTimers({ now: 10_000 });
    const { result, rerender } = renderHook(({ deadline }) => useSecondsLeft(deadline), {
      initialProps: { deadline: null as number | null },
    });
    expect(result.current).toBeNull();
    vi.setSystemTime(50_000);
    rerender({ deadline: 52_500 });
    // Measured from when the deadline arrived, not from the first render.
    expect(result.current).toBe(3);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(2);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(result.current).toBe(0);
  });

  it('flips to the last call once, 30 seconds before the deadline', () => {
    vi.useFakeTimers({ now: 0 });
    const { result } = renderHook(() => useLastCall(60_000));
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe(true);
  });
});
