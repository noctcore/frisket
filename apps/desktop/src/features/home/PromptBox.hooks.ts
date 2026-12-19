import { useState } from 'react';

import type { ProjectTypeId } from './copy.ts';

export interface PromptForm {
  readonly prompt: string;
  readonly setPrompt: (text: string) => void;
  readonly type: ProjectTypeId | null;
  /** Picks a kind of site; picking the chosen one again clears it. */
  readonly toggleType: (type: ProjectTypeId) => void;
  readonly ready: boolean;
}

/** The prompt text and the chosen kind of site. */
export function usePromptForm(): PromptForm {
  const [prompt, setPrompt] = useState('');
  const [type, setType] = useState<ProjectTypeId | null>(null);
  return {
    prompt,
    setPrompt,
    type,
    toggleType: (next) => {
      setType((current) => (current === next ? null : next));
    },
    ready: prompt.trim().length > 0,
  };
}
