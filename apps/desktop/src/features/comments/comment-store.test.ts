import type { CommentElement } from '@frisket/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { SidecarClient } from '../../lib/sidecar-client.ts';
import { CommentStore } from './comment-store.ts';

const ELEMENT: CommentElement = {
  stamp: 'src/sections/Header.tsx:18:9',
  index: 0,
  device: 'desktop',
  tag: 'button',
  component: null,
  text: '',
};

describe('CommentStore.add', () => {
  it('says why joined emoji are refused, sends nothing and keeps the error for the composer', async () => {
    const request = vi.fn();
    const store = new CommentStore({ request } as unknown as SidecarClient);
    const result = await store.add('ledgerly', ELEMENT, 'family \u{1F468}\u200d\u{1F469}');
    expect(result).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(store.project('ledgerly').error).toContain(
      'hidden characters (for example joined emoji)',
    );
  });
});
