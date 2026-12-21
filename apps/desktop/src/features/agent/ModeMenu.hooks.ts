import { type RefObject, useRef } from 'react';

import type { ModeChoice } from './ModeMenu.tsx';
import { type DontAskGate, useDontAskGate } from '../settings/DontAskConfirm.hooks.ts';

/** The composer's mode menu: its Don't ask gate, and the select focus returns to. */
export function useModeMenu(choice: ModeChoice): DontAskGate & {
  readonly selectRef: RefObject<HTMLSelectElement | null>;
} {
  const selectRef = useRef<HTMLSelectElement | null>(null);
  return { ...useDontAskGate(choice.mode, choice.onChange), selectRef };
}
