import { useEffect, useRef } from 'react';

import {
  clearFirstMessage,
  peekFirstMessage,
  peekFirstModel,
  setFirstMessage,
} from './first-message.ts';

/**
 * Sends the first message waiting for this project (a prompt from Home) once its folder is open.
 * Sent once; a refused message goes back to the composer so nothing typed is lost.
 */
export function useFirstMessage(
  projectId: string | undefined,
  cwd: string | null,
  send: (text: string, request?: undefined, startModel?: string) => Promise<boolean>,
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
    const model = peekFirstModel(projectId);
    clearFirstMessage(projectId);
    void send(text, undefined, model ?? undefined).then((accepted) => {
      if (accepted) return;
      // The composer owns a refused message while this panel is open (it can be edited, sent or
      // deleted there); only a panel that is already gone leaves it for the project's next one.
      if (mounted.current) restore(text);
      else setFirstMessage(projectId, text, model);
    });
  }, [projectId, cwd, send, restore]);
}
