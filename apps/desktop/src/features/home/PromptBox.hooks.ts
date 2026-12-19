import { type RefObject, useRef, useState } from 'react';

import type { ProjectTypeId } from './copy.ts';

export interface PromptForm {
  readonly prompt: string;
  readonly setPrompt: (text: string) => void;
  readonly type: ProjectTypeId | null;
  /** Picks a kind of site; picking the chosen one again clears it. */
  readonly toggleType: (type: ProjectTypeId) => void;
  readonly ready: boolean;
  /** Submitting with nothing written: the field says so and takes focus. */
  readonly missing: boolean;
  readonly fieldRef: RefObject<HTMLTextAreaElement | null>;
  /** Runs `onReady` when there is a prompt, else asks for one. */
  readonly submit: (onReady: () => void) => void;
}

/** The prompt text and the chosen kind of site. */
export function usePromptForm(): PromptForm {
  const [prompt, setPrompt] = useState('');
  const [type, setType] = useState<ProjectTypeId | null>(null);
  const [asked, setAsked] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const ready = prompt.trim().length > 0;
  return {
    prompt,
    setPrompt: (text) => {
      setPrompt(text);
      setAsked(false);
    },
    type,
    toggleType: (next) => {
      setType((current) => (current === next ? null : next));
    },
    ready,
    missing: asked && !ready,
    fieldRef,
    submit: (onReady) => {
      if (ready) {
        onReady();
        return;
      }
      setAsked(true);
      fieldRef.current?.focus();
    },
  };
}
