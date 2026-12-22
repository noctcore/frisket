import { useState } from 'react';

/** A hidden file input and a way to open its picker, with no ref read while rendering. */
export function useFilePicker(): {
  readonly bindInput: (element: HTMLInputElement | null) => void;
  readonly openPicker: () => void;
} {
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  return {
    bindInput: setInput,
    openPicker: () => {
      input?.click();
    },
  };
}
