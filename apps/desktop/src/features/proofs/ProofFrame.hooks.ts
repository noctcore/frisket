import { useEffect } from 'react';

/** Tells the selection the frame's paint scale whenever it is known and changes. */
export function useReportScale(scale: number | null, onScale: (scale: number) => void): void {
  useEffect(() => {
    if (scale !== null) onScale(scale);
  }, [scale, onScale]);
}
