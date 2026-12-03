import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';

import { type ToastApi, ToastContext, type ToastEntry, type ToastInput } from './toast-context.ts';

/** How long a toast without an action stays on screen. */
export const TOAST_DURATION_MS = 6000;
/** At most this many toasts at once; the oldest goes first. */
export const TOAST_LIMIT = 3;

type ToastEvent =
  | { readonly type: 'show'; readonly toast: ToastEntry }
  | { readonly type: 'dismiss'; readonly id: number };

export function toastReducer(
  toasts: readonly ToastEntry[],
  event: ToastEvent,
): readonly ToastEntry[] {
  if (event.type === 'show') return [...toasts, event.toast].slice(-TOAST_LIMIT);
  return toasts.filter((toast) => toast.id !== event.id);
}

export interface ToastQueue {
  readonly toasts: readonly ToastEntry[];
  readonly api: ToastApi;
}

/** The provider's state: the visible toasts and the memoised api the context hands out. */
export function useToastQueue(): ToastQueue {
  const [toasts, dispatch] = useReducer(toastReducer, []);
  const nextId = useRef(1);
  const show = useCallback((toast: ToastInput) => {
    const id = nextId.current;
    nextId.current += 1;
    dispatch({ type: 'show', toast: { ...toast, id } });
    return id;
  }, []);
  const dismiss = useCallback((id: number) => {
    dispatch({ type: 'dismiss', id });
  }, []);
  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  return { toasts, api };
}

/** Show and dismiss toasts from anywhere under a ToastProvider. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (api === null) throw new Error('useToast needs a ToastProvider above it');
  return api;
}

/**
 * The dismiss handler for one toast. With `autoDismiss` it also fires after TOAST_DURATION_MS;
 * the timer stops when the toast unmounts.
 */
export function useToastDismiss(
  id: number,
  onDismiss: (id: number) => void,
  autoDismiss: boolean,
): () => void {
  const dismiss = useCallback(() => {
    onDismiss(id);
  }, [onDismiss, id]);
  useEffect(() => {
    if (!autoDismiss) return undefined;
    const timer = setTimeout(dismiss, TOAST_DURATION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [dismiss, autoDismiss]);
  return dismiss;
}

/**
 * The element the toast region renders into. It stays the same element for the provider's life
 * and is moved into `target` (the top modal dialog) or back to the body, instead of the region
 * being portaled somewhere new: a new portal target would remount every toast, restart its
 * dismiss timer and insert a fresh, already filled live region.
 */
export function useToastHost(target: HTMLElement | null): HTMLElement {
  const [host] = useState(() => document.createElement('div'));
  useLayoutEffect(() => {
    (target ?? document.body).appendChild(host);
  }, [host, target]);
  useLayoutEffect(
    () => () => {
      host.remove();
    },
    [host],
  );
  return host;
}
