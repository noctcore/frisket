import { useCallback, useState } from 'react';

import { FILE_STEP, RENDER_STEP } from './diff-limits.ts';

/** A file row's open state, starting as decided from the diff's size. */
export function useFileOpen(initiallyOpen: boolean): [boolean, () => void] {
  const [open, setOpen] = useState(initiallyOpen);
  const toggle = useCallback(() => {
    setOpen((current) => !current);
  }, []);
  return [open, toggle];
}

/** How many items render; each call to `more` adds one batch of `step`. */
export function useRenderLimit(step: number = RENDER_STEP): [number, () => void] {
  const [limit, setLimit] = useState(step);
  const more = useCallback(() => {
    setLimit((current) => current + step);
  }, [step]);
  return [limit, more];
}

/** How many file rows the diff renders; each call to `more` adds one batch. */
export const useFileLimit = (): [number, () => void] => useRenderLimit(FILE_STEP);
