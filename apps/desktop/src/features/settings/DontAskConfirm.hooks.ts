import type { PermissionMode } from '@frisket/contracts';
import { useCallback, useState } from 'react';

/** A mode picker that holds Don't ask back until its warning is confirmed. */
export interface DontAskGate {
  /** The warning is open. */
  readonly confirming: boolean;
  /** A pick: Don't ask opens the warning (unless it is already on); any other mode goes through. */
  readonly pick: (mode: PermissionMode) => void;
  readonly cancel: () => void;
  readonly confirm: () => void;
}

/** Gate the picks of a permission mode picker whose current value is `current`. */
export function useDontAskGate(
  current: PermissionMode | null,
  onChange: (mode: PermissionMode) => void,
): DontAskGate {
  const [confirming, setConfirming] = useState(false);
  const pick = useCallback(
    (mode: PermissionMode) => {
      if (mode === 'dont-ask' && current !== 'dont-ask') setConfirming(true);
      else onChange(mode);
    },
    [current, onChange],
  );
  const cancel = useCallback(() => {
    setConfirming(false);
  }, []);
  const confirm = useCallback(() => {
    setConfirming(false);
    onChange('dont-ask');
  }, [onChange]);
  return { confirming, pick, cancel, confirm };
}
