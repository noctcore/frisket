import { useState } from 'react';

/** Whether a long value is shown in full, and the toggle for it. */
export function useExpanded(): { readonly open: boolean; toggle: () => void } {
  const [open, setOpen] = useState(false);
  return {
    open,
    toggle: () => {
      setOpen((value) => !value);
    },
  };
}
