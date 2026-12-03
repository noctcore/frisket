import { createContext } from 'react';

export type ToastTone = 'neutral' | 'pass' | 'warn' | 'fail';

export interface ToastAction {
  readonly label: string;
  readonly onAction: () => void;
}

export interface ToastInput {
  readonly title: string;
  readonly description?: string;
  readonly tone?: ToastTone;
  /** A toast with an action stays until dismissed, so nobody has to race a timer to use it. */
  readonly action?: ToastAction;
}

export interface ToastEntry extends ToastInput {
  readonly id: number;
}

export interface ToastApi {
  readonly show: (toast: ToastInput) => number;
  readonly dismiss: (id: number) => void;
}

export const ToastContext = createContext<ToastApi | null>(null);
