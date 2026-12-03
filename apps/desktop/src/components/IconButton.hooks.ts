import { useEffect } from 'react';

/** The type demands a label; this catches an empty one in dev, which names nothing either. */
export function useLabelWarning(label: string): void {
  useEffect(() => {
    if (import.meta.env.DEV && label.trim() === '') {
      console.warn('IconButton: `label` is empty, so the button has no accessible name.');
    }
  }, [label]);
}
