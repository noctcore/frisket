import { useCallback, useState } from 'react';

import { RENDER_STEP } from './diff-limits.ts';

/** A file row's open state, starting as decided from the diff's size. */
export function useFileOpen(initiallyOpen: boolean): [boolean, () => void] {
  const [open, setOpen] = useState(initiallyOpen);
  const toggle = useCallback(() => {
    setOpen((current) => !current);
  }, []);
  return [open, toggle];
}

/** How many lines an open file renders; each call to `more` adds one batch. */
export function useRenderLimit(): [number, () => void] {
  const [limit, setLimit] = useState(RENDER_STEP);
  const more = useCallback(() => {
    setLimit((current) => current + RENDER_STEP);
  }, []);
  return [limit, more];
}
