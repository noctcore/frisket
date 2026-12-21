import {
  type ProofFrameMessage,
  ProofFrameMessageSchema,
  PROOF_MESSAGE_VERSION,
  type ProofShellMessage,
} from '@frisket/contracts';

import { stampTarget } from './selection-store.ts';

/** The parts of a `message` event the gate reads. */
export interface IncomingMessage {
  readonly origin: string;
  readonly source: unknown;
  readonly data: unknown;
}

/** A message that passed the gate, with the device of the proof that sent it. */
export interface AcceptedMessage {
  readonly device: string;
  readonly message: ProofFrameMessage;
}

/** The origin of the checked proof address (`http://127.0.0.1:<port>/`), without the slash. */
export function frameOrigin(src: string): string {
  return new URL(src).origin;
}

/**
 * The shell's only trust check on what a proof frame says. A message passes when all hold:
 *
 * - it comes from the current proof origin (`src`, from `proofOrigin`), so a frame that navigated
 *   to another loopback port or host is not heard;
 * - its source window is one of the proof frames' own windows, so another window or frame on the
 *   same origin is not heard;
 * - it parses with the contract's schema (version tag, known type, bounded sizes; oversize is
 *   refused, never cut);
 * - a `select` from a proof whose overlay said `ready` arrives only while selecting is on; one from
 *   a proof that never said it is an older overlay (always selecting) and is heard as before;
 * - every stamp in it (each pin's, for a `pinRects`) reads as a safe project path through the
 *   shared stamp parser.
 *
 * Anything else returns null and is dropped without a word. Passing proves only that the page in
 * a proof sent it: the page's own scripts and the agent's edits can post too, so callers treat
 * the content as a claim and reach files only through `projects.readFile`.
 */
export function acceptProofMessage(
  event: IncomingMessage,
  src: string | null,
  frames: ReadonlyMap<string, HTMLIFrameElement>,
  selecting: boolean,
  /** Devices whose overlay answered hello with `ready`, so it knows `mode`. */
  current: ReadonlySet<string>,
): AcceptedMessage | null {
  if (src === null || event.source === null || event.origin !== frameOrigin(src)) return null;
  let device: string | null = null;
  for (const [id, frame] of frames) {
    if (frame.contentWindow !== null && frame.contentWindow === event.source) device = id;
  }
  if (device === null) return null;
  const parsed = ProofFrameMessageSchema.safeParse(event.data);
  if (!parsed.success) return null;
  const message = parsed.data;
  // Selecting is opt in: while it is off a `select` is a stray or forged message, never a click.
  // A frame whose overlay said it knows `mode` selects only while Select is on. One that never
  // said so is an older overlay, which cannot be switched off: its selection is heard (and tells
  // the shell what it is).
  if (message.type === 'select' && !selecting && current.has(device)) return null;
  const stamps =
    message.type === 'clear' || message.type === 'ready'
      ? []
      : message.type === 'pinRects'
        ? message.pins.map((pin) => pin.stamp)
        : [message.stamp];
  if (stamps.some((stamp) => stampTarget(stamp) === null)) return null;
  return { device, message };
}

/** Posts to one proof frame, always naming the proof origin as the only allowed target. */
export function postToFrame(
  frame: HTMLIFrameElement,
  src: string,
  message: ProofShellMessage,
): void {
  frame.contentWindow?.postMessage(message, frameOrigin(src));
}

export const HELLO: ProofShellMessage = { frisket: PROOF_MESSAGE_VERSION, type: 'hello' };
