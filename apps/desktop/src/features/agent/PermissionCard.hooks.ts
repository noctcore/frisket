import type { PermissionDecision } from '@frisket/contracts';
import { type FocusEvent, useEffect, useRef, useState } from 'react';

import { nowMs } from '../../lib/clock.ts';
import { LAST_CALL_SECONDS } from './permission-copy.ts';

/** The Deny button of the oldest card still waiting (marked `data-permission-deny`), if any. */
const firstWaitingDeny = (): HTMLButtonElement | null =>
  document.querySelector<HTMLButtonElement>('[data-permission-deny]');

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

const LAST_CALL_MS = LAST_CALL_SECONDS * 1_000;

/**
 * True once `deadline` (epoch ms) is at most 30 seconds away. One timer per deadline, so the
 * panel that reads it re-renders once, not every second.
 */
export function useLastCall(deadline: number | null): boolean {
  const near = (): boolean => deadline !== null && deadline - nowMs() <= LAST_CALL_MS;
  const [flag, setFlag] = useState(() => ({ deadline, on: near() }));
  if (flag.deadline !== deadline) setFlag({ deadline, on: near() });
  const on = flag.deadline === deadline && flag.on;
  useEffect(() => {
    if (deadline === null || on) return undefined;
    const timer = setTimeout(
      () => {
        setFlag({ deadline, on: true });
      },
      deadline - LAST_CALL_MS - nowMs(),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [deadline, on]);
  return on;
}

export interface PermissionCardState {
  readonly denyRef: React.RefObject<HTMLButtonElement | null>;
  readonly outcomeRef: React.RefObject<HTMLParagraphElement | null>;
  /** The answer on its way, until the sidecar takes it or refuses it. */
  readonly pending: PermissionDecision | null;
  readonly error: string | null;
  /** Seconds until the request is denied; null when it has no deadline or is answered. */
  readonly secondsLeft: number | null;
  reply: (decision: PermissionDecision) => void;
  onFocus: () => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
}

/**
 * Focus and answer state of one permission card. Focus lands on Deny when the request first
 * shows (the oldest one, when several wait); when the request ends while focus was in the card,
 * focus moves to the next waiting card's Deny, or else to the line that records the answer, so
 * the person stays at this spot in the conversation.
 */
export function usePermissionCard(
  open: boolean,
  deadline: number | null,
  onReply: (decision: PermissionDecision) => Promise<void>,
): PermissionCardState {
  const denyRef = useRef<HTMLButtonElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const focusInside = useRef(false);
  const firstOpen = useRef(open);
  const [pending, setPending] = useState<PermissionDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The card ticks on its own, so the rest of the conversation does not re-render each second.
  const secondsLeft = useSecondsLeft(open ? deadline : null);

  useEffect(() => {
    // Only a request that shows while waiting takes focus, an old one in the transcript does
    // not; and with several open, the oldest keeps it so a new one never pulls focus away.
    if (firstOpen.current && firstWaitingDeny() === denyRef.current) denyRef.current?.focus();
  }, []);

  useEffect(() => {
    if (open || !focusInside.current) return;
    // The next request still waiting takes focus; with none left, the line that records this one.
    (firstWaitingDeny() ?? outcomeRef.current)?.focus();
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
    secondsLeft,
    reply,
    onFocus: () => {
      focusInside.current = true;
    },
    onBlur: (event) => {
      focusInside.current = event.currentTarget.contains(event.relatedTarget);
    },
  };
}
