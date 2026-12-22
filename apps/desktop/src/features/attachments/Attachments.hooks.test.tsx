// @vitest-environment happy-dom
import { TURN_IMAGES_MAX } from '@frisket/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useAttachments } from './Attachments.hooks.ts';
import { fileOf, pngBytes, SIGNATURES } from './fixtures.ts';
import { imageRoom } from './limits.ts';

vi.mock('./raster.ts', () => ({
  openImage: () =>
    Promise.resolve({
      render: () => Promise.resolve({ png: pngBytes(), thumbnail: 'data:image/png;base64,AAAA' }),
      close: () => undefined,
    }),
}));

const pictures = (count: number) =>
  Array.from({ length: count }, (_, at) =>
    fileOf(SIGNATURES.png, `p${String(at)}.png`, 'image/png'),
  );

describe('the turn image limit', () => {
  it('counts a selection crop and the attachments together', () => {
    expect([imageRoom(0), imageRoom(0, 1), imageRoom(2, 1), imageRoom(3), imageRoom(5, 1)]).toEqual(
      [TURN_IMAGES_MAX, TURN_IMAGES_MAX - 1, 0, 0, 0],
    );
  });

  it('keeps crop plus attachments within it, and says why a picture was left out', async () => {
    const { result } = renderHook(() => useAttachments(1));
    act(() => {
      result.current.add(pictures(TURN_IMAGES_MAX));
    });
    await waitFor(() => {
      expect(result.current.items).toHaveLength(TURN_IMAGES_MAX - 1);
    });
    expect(result.current.room).toBe(0);
    expect(result.current.notice).toBe(
      'A message holds up to 3 images (the selection crop counts as one), so 1 image was left out.',
    );
    // Removing one makes room again, and clearing forgets the row.
    act(() => {
      result.current.remove(result.current.items[0]?.id ?? '');
    });
    expect(result.current.room).toBe(1);
    expect(result.current.notice).toBeNull();
  });

  it('counts pictures still being read, so a second batch cannot overshoot', async () => {
    const { result } = renderHook(() => useAttachments());
    act(() => {
      result.current.add(pictures(2));
      result.current.add(pictures(2));
    });
    await waitFor(() => {
      expect(result.current.items).toHaveLength(TURN_IMAGES_MAX);
    });
    expect(result.current.notice).toContain('1 image was left out');
  });

  it('keeps counting a picture that is still being read when the row is cleared', async () => {
    const { result } = renderHook(() => useAttachments());
    act(() => {
      result.current.add(pictures(2));
    });
    act(() => {
      result.current.clear();
    });
    await waitFor(() => {
      expect(result.current.items).toHaveLength(2);
    });
    act(() => {
      result.current.add(pictures(2));
    });
    await waitFor(() => {
      expect(result.current.items).toHaveLength(TURN_IMAGES_MAX);
    });
  });
});
