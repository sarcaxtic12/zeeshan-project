import { useSyncExternalStore } from 'react';

export type SnackbarTone = 'neutral' | 'gain' | 'warn' | 'loss';

export interface SnackbarItem {
  id: string;
  message: string;
  tone: SnackbarTone;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs: number;
}

export interface ShowSnackbarOptions {
  message: string;
  tone?: SnackbarTone;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
  durationMs?: number;
}

let currentItem: SnackbarItem | null = null;
const listeners = new Set<() => void>();
let timerId: ReturnType<typeof setTimeout> | null = null;

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function clearTimer(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function scheduleDismiss(durationMs: number): void {
  clearTimer();
  if (durationMs > 0) {
    timerId = setTimeout(() => {
      currentItem = null;
      timerId = null;
      notify();
    }, durationMs);
  }
}

export function showSnackbar(options: ShowSnackbarOptions): string {
  const id = `sb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const durationMs = options.durationMs ?? 6000;
  currentItem = {
    id,
    message: options.message,
    tone: options.tone ?? 'neutral',
    actionLabel: options.actionLabel,
    onAction: options.onAction,
    durationMs,
  };
  notify();
  scheduleDismiss(durationMs);
  return id;
}

export function dismissSnackbar(id?: string): void {
  if (id && currentItem?.id !== id) return;
  clearTimer();
  currentItem = null;
  notify();
}

export function pauseSnackbarTimer(): void {
  clearTimer();
}

export function resumeSnackbarTimer(): void {
  if (currentItem && currentItem.durationMs > 0) {
    scheduleDismiss(currentItem.durationMs);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): SnackbarItem | null {
  return currentItem;
}

export function useSnackbar(): {
  snackbar: SnackbarItem | null;
  showSnackbar: typeof showSnackbar;
  dismissSnackbar: typeof dismissSnackbar;
  pauseSnackbarTimer: typeof pauseSnackbarTimer;
  resumeSnackbarTimer: typeof resumeSnackbarTimer;
} {
  const snackbar = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    snackbar,
    showSnackbar,
    dismissSnackbar,
    pauseSnackbarTimer,
    resumeSnackbarTimer,
  };
}
