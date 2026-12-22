import { useEffect, useRef } from 'react';

import {
  clearFirstMessage,
  peekFirstMessage,
  peekFirstImages,
  peekFirstModel,
  setFirstMessage,
} from './first-message.ts';
import type { Attachment } from '../attachments/Attachments.hooks.ts';
import type { TurnAttachment } from '../../lib/session-state.ts';

/**
 * Sends the first message waiting for this project (a prompt from Home) once its folder is open.
 * Sent once, with the pictures attached on Home; a refused message goes back to the composer
 * (pictures included) so nothing typed is lost.
 */
export function useFirstMessage(
  projectId: string | undefined,
  cwd: string | null,
  send: (
    text: string,
    request?: undefined,
    startModel?: string,
    attachments?: readonly TurnAttachment[],
  ) => Promise<boolean>,
  restore: (text: string) => void,
  restoreImages: (images: readonly Attachment[]) => void,
  /** Keeps the pictures for the composer in case the session fails to start. */
  rememberImages: (images: readonly Attachment[]) => void,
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
    const images = peekFirstImages(projectId);
    clearFirstMessage(projectId);
    // A session that cannot start hands the text back; the pictures come back with it.
    rememberImages(images);
    void send(text, undefined, model ?? undefined, images).then((accepted) => {
      if (accepted) return;
      // The composer owns a refused message while this panel is open (it can be edited, sent or
      // deleted there); only a panel that is already gone leaves it for the project's next one.
      if (mounted.current) {
        restore(text);
        restoreImages(images);
      } else setFirstMessage(projectId, text, model, images);
    });
  }, [projectId, cwd, send, restore, restoreImages, rememberImages]);
}
