import { useEffect, useRef } from 'react';

import { clearFirstMessage, peekFirstMessage, setFirstMessage } from './first-message.ts';

/**
 * Sends the first message waiting for this project (a prompt from Home) once its folder is open.
 * Sent once; a refused message goes back to the composer so nothing typed is lost.
 */
export function useFirstMessage(
  projectId: string | undefined,
  cwd: string | null,
  send: (text: string) => Promise<boolean>,
  restore: (text: string) => void,
): void {
  const sent = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (projectId === undefined || cwd === null || sent.current) return;
    const text = peekFirstMessage(projectId);
    if (text === null) return;
    sent.current = true;
    clearFirstMessage(projectId);
    void send(text).then((accepted) => {
      if (accepted) return;
      // The composer owns a refused message while this panel is open (it can be edited, sent or
      // deleted there); only a panel that is already gone leaves it for the project's next one.
      if (mounted.current) restore(text);
      else setFirstMessage(projectId, text);
    });
  }, [projectId, cwd, send, restore]);
}
