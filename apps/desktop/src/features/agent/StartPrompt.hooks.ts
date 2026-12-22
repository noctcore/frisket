import { useEffect } from 'react';

import type { AgentChat } from './AgentPanel.hooks.ts';

/**
 * Puts the prompt of a start that failed in this folder back in the composer, once, when the
 * composer is empty. The store keeps it per folder, so it lands in the panel showing that folder,
 * even when the start failed while the person was away or on another project.
 */
export function useReturnedStartPrompt(
  chat: Pick<AgentChat, 'startFailedPrompt' | 'takeStartPrompt'>,
  draft: string,
  setDraft: (text: string) => void,
  /** Called after the prompt came back, so the pictures it carried can come back with it. */
  onTaken?: () => void,
): void {
  const { startFailedPrompt, takeStartPrompt } = chat;
  useEffect(() => {
    if (startFailedPrompt === null || draft !== '') return;
    const prompt = takeStartPrompt();
    if (prompt === null) return;
    setDraft(prompt);
    onTaken?.();
  }, [startFailedPrompt, takeStartPrompt, draft, setDraft, onTaken]);
}
