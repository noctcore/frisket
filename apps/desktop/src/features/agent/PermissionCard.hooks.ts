import type { PermissionDecision } from '@frisket/contracts';
import { type FocusEvent, useEffect, useRef, useState } from 'react';

import { nowMs } from '../../lib/clock.ts';

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Whole seconds until `deadline` (epoch ms), ticking once a second; null without a deadline.
 * Never below zero.
 */
export function useSecondsLeft(deadline: number | null): number | null {
  const [clockState, setClockState] = useState(() => ({ deadline, now: nowMs() }));
  // A new deadline restarts from the real time, not the time the panel first rendered.
  if (clockState.deadline !== deadline) setClockState({ deadline, now: nowMs() });
  useEffect(() => {
    if (deadline === null) return undefined;
    const timer = setInterval(() => {
      setClockState({ deadline, now: nowMs() });
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [deadline]);
  return deadline === null ? null : Math.max(0, Math.ceil((deadline - clockState.now) / 1_000));
}

export interface PermissionCardState {
  readonly denyRef: React.RefObject<HTMLButtonElement | null>;
  readonly outcomeRef: React.RefObject<HTMLParagraphElement | null>;
  /** The answer on its way, until the sidecar takes it or refuses it. */
  readonly pending: PermissionDecision | null;
  readonly error: string | null;
  reply: (decision: PermissionDecision) => void;
  onFocus: () => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
}

/**
 * Focus and answer state of one permission card. Focus lands on Deny when the request first
 * shows; when the request ends while focus was in the card, focus moves to the line that
 * records the answer, so the person stays at this spot in the conversation.
 */
export function usePermissionCard(
  open: boolean,
  onReply: (decision: PermissionDecision) => Promise<void>,
): PermissionCardState {
  const denyRef = useRef<HTMLButtonElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const focusInside = useRef(false);
  const firstOpen = useRef(open);
  const [pending, setPending] = useState<PermissionDecision | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Only a request that shows while waiting takes focus; an old one in the transcript does not.
    if (firstOpen.current) denyRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open && focusInside.current) outcomeRef.current?.focus();
  }, [open]);

  const reply = (decision: PermissionDecision) => {
    setPending(decision);
    setError(null);
    onReply(decision).catch((reason: unknown) => {
      setPending(null);
      setError(messageOf(reason));
    });
  };

  return {
    denyRef,
    outcomeRef,
    pending,
    error,
    reply,
    onFocus: () => {
      focusInside.current = true;
    },
    onBlur: (event) => {
      focusInside.current = event.currentTarget.contains(event.relatedTarget);
    },
  };
}
