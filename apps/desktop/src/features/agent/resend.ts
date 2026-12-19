import { type CommandRequest, isCommentsRequest } from '../../lib/session-state.ts';

/** Said in the chip and the prompt when a command goes again without its crop. */
export const CROP_NOT_RESENT = 'The crop was not kept, so it was not sent again.';

/**
 * A command's request ready to send again. The crop's image lives only in memory, so a request
 * whose image is gone goes without the crop, and says so.
 */
export function resendable(request: CommandRequest): CommandRequest {
  if (isCommentsRequest(request)) return request;
  const { selection, images } = request;
  if (selection.crop === null || images.length >= selection.crop.image) return request;
  return { selection: { ...selection, crop: null, cropNote: CROP_NOT_RESENT }, images: [] };
}
